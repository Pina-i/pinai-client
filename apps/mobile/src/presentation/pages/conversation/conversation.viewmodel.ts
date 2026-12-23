import { oneAtATime } from "@pinai/domain/lib/one-at-a-time"
import { groupFact } from "@pinai/domain/models/conversation-list"
import { actorUriToAddress, asActorUri } from "@pinai/domain/models/identity"
import { noticePreview } from "@pinai/domain/models/message-notice"
import type { CachedTimelineMessage } from "@pinai/domain/ports/conversation-cache.port"
import { editMessageUseCase } from "@pinai/domain/usecases/dm/edit-message.usecase"
import { fillFromArchiveUseCase } from "@pinai/domain/usecases/dm/fill-from-archive.usecase"
import { loadConversationUseCase } from "@pinai/domain/usecases/dm/load-conversation.usecase"
import { reactUseCase, type ReactionRoute } from "@pinai/domain/usecases/dm/react.usecase"
import type { SendRoute } from "@pinai/domain/usecases/dm/send-message.usecase"
import { setStringAsync } from "expo-clipboard"
import { router } from "expo-router"
import { type RefObject, useCallback, useEffect, useMemo, useReducer, useRef, useState } from "react"
import { AccessibilityInfo, type FlatList, Keyboard, type TextInputInstance } from "react-native"
import { getConversationCache, getDmPort, getE2eePort, getGroupPort } from "@/ioc"
import { clearUnread, refreshConversationList, useConversationList } from "@/presentation/_libs/conversation-list"
import { dismissConversationNotice } from "@/presentation/_libs/message-notices"
import { messageSends, sendContext } from "@/presentation/_libs/message-sends"
import { showConversation } from "@/presentation/_libs/open-conversation"
import { onSocketConnected } from "@/presentation/_libs/socket"
import { warnE2ee } from "@/presentation/_libs/warn-e2ee"
import { timeOfDay } from "@/presentation/_libs/message-time"
import { useConversationTimeline } from "@/presentation/hooks/use-conversation-timeline"
import type { WindowFrame } from "@/presentation/molecules/attachment-image/on-screen-images"
import { AFTER_SHEET_MS } from "@/presentation/molecules/sheet/sheet"
import { useAppStore } from "@/store/store"
import { useComposerAttachments } from "./attachments.viewmodel"
import { composerReducer, EMPTY_COMPOSER } from "./composer-state"
import { messageActions, offersActions, ownReactions, quickReactions, replyTarget } from "./message-actions"
import { messageImages } from "./message-images"
import { timelineRows, type TimelineRow } from "./timeline-rows"

type History = "loading" | "loaded" | "failed"

/**
 * A conversation: its timeline from the phone's cache, its first history page read as it opens — which marks it read on
 * the IdP — and again when the socket comes back; the text sent through the app's `MessageSends`.
 */
export function useConversationViewModel(conversationId: string, listRef: RefObject<FlatList<TimelineRow<CachedTimelineMessage>> | null>) {
    const user = useAppStore((s) => s.user)
    const list = useConversationList()
    const at = list ? list.rows.findIndex((row) => row.id === conversationId) : -1
    const row = list && at >= 0 ? list.rows[at] : null
    const summary = list && at >= 0 ? list.summaries[at] : null
    const muted = useAppStore((s) => s.notifications.mutedConversations.includes(conversationId))
    const timeline = useConversationTimeline(conversationId)
    const [history, setHistory] = useState<History>("loading")
    const [composer, dispatch] = useReducer(composerReducer, EMPTY_COMPOSER)
    const { draft, replyingTo } = composer
    const setDraft = useCallback((text: string) => dispatch({ type: "type", text }), [])
    const attachments = useComposerAttachments()
    const [actionsFor, setActionsFor] = useState<string | null>(null)
    const [pickingEmoji, setPickingEmoji] = useState(false)
    const [viewing, setViewing] = useState<{ messageId: string; attachmentId: string; origin: WindowFrame | null; opening: number } | null>(null)
    const inputRef = useRef<TextInputInstance>(null)
    const focusTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
    useEffect(() => () => clearTimeout(focusTimer.current), [])

    // One read at a time: one asked meanwhile runs once after it, for what came during the first.
    const load = useMemo(
        () =>
            oneAtATime(async () => {
                const { idpUrl, accessToken, user } = useAppStore.getState()
                if (!idpUrl || !accessToken || !user) return
                clearUnread(conversationId)
                const deps = { e2ee: getE2eePort(), cache: getConversationCache() }
                try {
                    const unread = await loadConversationUseCase({ idpUrl, accessToken }, conversationId, user, {
                        ...deps,
                        port: getDmPort(),
                        refreshList: refreshConversationList,
                    })
                    setHistory("loaded")
                    // Not waited for: the history shows meanwhile.
                    fillFromArchiveUseCase({ idpUrl, accessToken }, conversationId, user.address, unread, deps).catch((error: unknown) =>
                        warnE2ee(`reading ${conversationId}'s unreadable messages from the archive`, error)
                    )
                } catch (error) {
                    warnE2ee(`loading the conversation ${conversationId}`, error)
                    setHistory((was) => (was === "loaded" ? was : "failed"))
                }
            }),
        [conversationId]
    )

    useEffect(() => {
        dismissConversationNotice(conversationId)
        return showConversation(conversationId)
    }, [conversationId])
    useEffect(() => {
        void load()
        // The socket closes in the background: back in front, what came meanwhile is read, and marked read.
        return onSocketConnected(() => void load())
    }, [load])
    useEffect(() => {
        messageSends()
            .settleStale(conversationId)
            .catch((error: unknown) => warnE2ee(`settling the sends of ${conversationId}`, error))
    }, [conversationId])

    const myActorUri = user?.actor_uri ?? ""
    const rows = useMemo(() => (timeline ? timelineRows(timeline, myActorUri, new Date()) : []), [timeline, myActorUri])

    const avatars = useMemo(() => {
        const byAddress = new Map<string, string | null>()
        for (const member of summary?.members ?? []) byAddress.set(actorUriToAddress(member.actorUri), member.avatarUrl)
        if (user) byAddress.set(user.address, user.avatar_url ?? null)
        return byAddress
    }, [summary, user])

    const removed = row?.removedAt != null
    const route = useMemo<SendRoute | null>(
        () =>
            row
                ? {
                      conversationId: row.id,
                      kind: row.kind,
                      recipientAddress: row.address,
                      recipientActorUri: row.actorUri ? asActorUri(row.actorUri) : null,
                  }
                : null,
        [row]
    )
    const canWrite = route !== null && !removed && (route.kind === "group" || route.recipientActorUri !== null)

    const reactionRoute = useMemo<ReactionRoute | null>(() => {
        if (!route) return null
        if (route.kind === "group") return { kind: "group" }
        return route.recipientActorUri ? { kind: "dm", recipientAddress: route.recipientAddress } : null
    }, [route])
    const canReact = canWrite && reactionRoute !== null
    const myAddress = user?.address
    const actionsOf = useCallback(
        (message: CachedTimelineMessage) => messageActions(message, { canWrite: canReact, myAddress }),
        [canReact, myAddress]
    )

    const react = useCallback(
        (messageId: string, emoji: string) => {
            const { idpUrl, accessToken, user } = useAppStore.getState()
            if (!canReact || !user) return
            const report = (error: unknown) => warnE2ee(`reacting to ${messageId}`, error)
            reactUseCase(
                { conversationId, messageId, emoji },
                {
                    me: { address: user.address, name: user.display_name ?? user.preferred_username },
                    route: reactionRoute,
                    session: idpUrl && accessToken ? { idpUrl, accessToken } : null,
                },
                {
                    e2ee: getE2eePort(),
                    dm: getDmPort(),
                    group: getGroupPort(),
                    cache: getConversationCache(),
                    newId: () => crypto.randomUUID(),
                    report,
                }
            ).catch(report)
        },
        [canReact, conversationId, reactionRoute]
    )

    const actionsMessage = useMemo(() => {
        const found = actionsFor ? rows.find((r) => r.kind === "message" && r.id === actionsFor) : undefined
        return found?.kind === "message" && offersActions(actionsOf(found.message)) ? found.message : null
    }, [actionsFor, rows, actionsOf])
    const actions = useMemo(() => actionsMessage && actionsOf(actionsMessage), [actionsMessage, actionsOf])
    const chosenEmojis = useMemo(() => (actionsMessage && actions?.react ? ownReactions(actionsMessage.reactions) : []), [actionsMessage, actions])
    const openActions = useCallback((messageId: string) => {
        Keyboard.dismiss()
        setPickingEmoji(false)
        setActionsFor(messageId)
    }, [])
    const closeActions = useCallback(() => setActionsFor(null), [])
    const reactFromActions = useCallback(
        (emoji: string) => {
            if (actionsMessage && actions?.react) react(actionsMessage.id, emoji)
            setActionsFor(null)
        },
        [actionsMessage, actions, react]
    )
    const moreEmojis = useCallback(() => setPickingEmoji(true), [])
    const backToActions = useCallback(() => {
        Keyboard.dismiss()
        setPickingEmoji(false)
    }, [])
    const copyFromActions = useCallback(() => {
        setActionsFor(null)
        if (!actionsMessage || !actions?.copy) return
        setStringAsync(actionsMessage.content)
            .then(() => AccessibilityInfo.announceForAccessibility("Copied"))
            .catch((error: unknown) => warnE2ee(`copying ${actionsMessage.id}`, error))
    }, [actionsMessage, actions])

    const openImage = useCallback((messageId: string, attachmentId: string, origin: WindowFrame | null) => {
        Keyboard.dismiss()
        setViewing((was) => ({ messageId, attachmentId, origin, opening: (was?.opening ?? 0) + 1 }))
    }, [])
    const closeImage = useCallback(() => setViewing(null), [])
    // Its message gone from the timeline, the viewer goes with it.
    const viewer = useMemo(() => {
        const found = viewing ? rows.find((r) => r.kind === "message" && r.id === viewing.messageId) : undefined
        if (!viewing || found?.kind !== "message") return null
        const message = found.message
        const images = messageImages(message)
        const startIndex = images.findIndex((key) => key.id === viewing.attachmentId)
        if (startIndex < 0) return null
        return {
            key: `${message.id}:${viewing.opening}`,
            images,
            startIndex,
            origin: viewing.origin,
            author: {
                name: message.author,
                seed: message.authorAddress ?? message.author,
                avatarUrl: (message.authorAddress && avatars.get(message.authorAddress)) || null,
                own: message.authorAddress === myAddress,
            },
            time: timeOfDay(message.createdAt),
            text: message.content,
            edited: message.edited === true,
        }
    }, [viewing, rows, avatars, myAddress])

    const focusComposer = useCallback((delay: number) => {
        clearTimeout(focusTimer.current)
        focusTimer.current = setTimeout(() => inputRef.current?.focus(), delay)
    }, [])
    // Read from the cache as pressed, not from the rows, so the rows' callback stays the same and they stay memoised.
    const takeReply = useCallback(
        (messageId: string) => {
            const message = getConversationCache()
                .snapshot(conversationId)
                ?.messages.find((m) => m.id === messageId)
            if (!message || !actionsOf(message).reply) return false
            dispatch({ type: "reply", target: replyTarget(message) })
            return true
        },
        [conversationId, actionsOf]
    )
    const startReply = useCallback(
        (messageId: string) => {
            if (takeReply(messageId)) focusComposer(0)
        },
        [takeReply, focusComposer]
    )
    const cancelReply = useCallback(() => dispatch({ type: "cancelReply" }), [])
    const replyFromActions = useCallback(() => {
        setActionsFor(null)
        if (actionsMessage && takeReply(actionsMessage.id)) focusComposer(AFTER_SHEET_MS)
    }, [actionsMessage, takeReply, focusComposer])

    const editFromActions = useCallback(() => {
        setActionsFor(null)
        if (!actionsMessage || !actions?.edit) return
        dispatch({ type: "edit", messageId: actionsMessage.id, text: actionsMessage.content })
        focusComposer(AFTER_SHEET_MS)
    }, [actionsMessage, actions, focusComposer])
    const editingId = composer.editing?.messageId
    const editingMessage = useMemo(() => {
        const found = editingId ? rows.find((r) => r.kind === "message" && r.id === editingId) : undefined
        return found?.kind === "message" && actionsOf(found.message).edit ? found.message : null
    }, [editingId, rows, actionsOf])
    // Gone from the cache, or no longer the user's to edit (removed from the group): the draft comes back.
    if (composer.editing && !editingMessage) dispatch({ type: "leaveEdit" })
    const cancelEdit = useCallback(() => dispatch({ type: "leaveEdit" }), [])
    const saveEdit = useCallback(() => {
        const { idpUrl, accessToken, user } = useAppStore.getState()
        const { editing, draft: text } = composer
        if (!editing || !user || text.trim() === "") return
        const { messageId } = editing
        dispatch({ type: "leaveEdit" })
        const report = (error: unknown) => warnE2ee(`editing ${messageId}`, error)
        const failed = () => dispatch({ type: "edit", messageId, text, failed: true })
        editMessageUseCase(
            { conversationId, messageId, text },
            { me: { address: user.address }, session: idpUrl && accessToken ? { idpUrl, accessToken } : null },
            { e2ee: getE2eePort(), dm: getDmPort(), cache: getConversationCache(), report }
        )
            .then((outcome) => outcome === "failed" && failed())
            .catch((error: unknown) => {
                report(error)
                failed()
            })
    }, [composer, conversationId])

    const scrollToNewest = useCallback(() => listRef.current?.scrollToOffset({ offset: 0, animated: true }), [listRef])

    const { canSendWith, take } = attachments
    const send = useCallback(() => {
        const { idpUrl, user } = useAppStore.getState()
        if (!canSendWith(draft) || !route || !canWrite || !idpUrl || !user) return
        const { attachmentIds, attachmentKeys } = take()
        dispatch({ type: "sent" })
        messageSends()
            .send(
                { ...route, content: draft.trim(), replyTo: replyingTo && { ...replyingTo.to }, attachmentIds, attachmentKeys },
                sendContext(idpUrl, user)
            )
            .catch((error: unknown) => warnE2ee(`sending to ${conversationId}`, error))
        scrollToNewest()
    }, [canSendWith, take, draft, route, canWrite, replyingTo, conversationId, scrollToNewest])

    const retry = useCallback(
        (messageId: string) => {
            const { idpUrl, user } = useAppStore.getState()
            if (!route || !idpUrl || !user) return
            messageSends()
                .retry(route, messageId, sendContext(idpUrl, user))
                // An undelivered message goes out again as a new one, at the end.
                .then((outcome) => outcome === "resent" && scrollToNewest())
                .catch((error: unknown) => warnE2ee(`sending ${messageId} again`, error))
        },
        [route, scrollToNewest]
    )

    const back = useCallback(() => (router.canGoBack() ? router.back() : router.replace("/home")), [])

    const empty = rows.length === 0
    return {
        rows,
        avatars,
        myAddress,
        name: row?.displayName ?? "",
        isGroup: row?.kind === "group",
        avatarSeed: row?.address ?? conversationId,
        avatarUrl: row?.kind === "dm" ? (summary?.members[0]?.avatarUrl ?? null) : null,
        muted: muted && !removed,
        headLine: row?.kind === "group" ? groupFact(row) : null,
        unavailable: list !== null && row === null,
        removed,
        canWrite,
        loading: empty && (timeline === undefined || history === "loading"),
        empty: empty && timeline !== undefined && history === "loaded",
        loadFailed: history === "failed",
        reload: () => void load(),
        draft,
        setDraft,
        inputRef,
        send,
        canSend: composer.editing ? draft.trim() !== "" : canSendWith(draft),
        attachments,
        retry,
        actionsOf,
        react,
        actions: actionsMessage &&
            actions && {
                messageId: actionsMessage.id,
                reactions: actions.react ? quickReactions(actionsMessage.reactions) : null,
                chosen: chosenEmojis,
                pickingEmoji: pickingEmoji && actions.react,
                reply: actions.reply,
                edit: actions.edit,
                copy: actions.copy,
            },
        openActions,
        closeActions,
        reactFromActions,
        moreEmojis,
        backToActions,
        copyFromActions,
        reply: replyingTo && { author: replyingTo.to.author, excerpt: replyingTo.excerpt },
        editing: composer.editing &&
            editingMessage && {
                excerpt: noticePreview(editingMessage) ?? editingMessage.content,
                failed: composer.editing.failed,
            },
        editFromActions,
        cancelEdit,
        saveEdit,
        startReply,
        cancelReply,
        replyFromActions,
        viewer,
        openImage,
        closeImage,
        back,
    }
}
