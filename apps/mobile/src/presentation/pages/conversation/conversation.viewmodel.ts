import { oneAtATime } from "@pinai/domain/lib/one-at-a-time"
import { groupFact } from "@pinai/domain/models/conversation-list"
import { actorUriToAddress, asActorUri } from "@pinai/domain/models/identity"
import type { CachedTimelineMessage } from "@pinai/domain/ports/conversation-cache.port"
import { loadConversationUseCase } from "@pinai/domain/usecases/dm/load-conversation.usecase"
import { reactUseCase, type ReactionRoute } from "@pinai/domain/usecases/dm/react.usecase"
import type { SendRoute } from "@pinai/domain/usecases/dm/send-message.usecase"
import { setStringAsync } from "expo-clipboard"
import { router } from "expo-router"
import { type RefObject, useCallback, useEffect, useMemo, useRef, useState } from "react"
import { AccessibilityInfo, type FlatList, Keyboard, type TextInputInstance } from "react-native"
import { getConversationCache, getDmPort, getE2eePort, getGroupPort } from "@/ioc"
import { clearUnread, refreshConversationList, useConversationList } from "@/presentation/_libs/conversation-list"
import { dismissConversationNotice } from "@/presentation/_libs/message-notices"
import { messageSends, sendContext } from "@/presentation/_libs/message-sends"
import { showConversation } from "@/presentation/_libs/open-conversation"
import { onSocketConnected } from "@/presentation/_libs/socket"
import { warnE2ee } from "@/presentation/_libs/warn-e2ee"
import { useConversationTimeline } from "@/presentation/hooks/use-conversation-timeline"
import { useAppStore } from "@/store/store"
import { messageActions, offersActions, quickReactions, replyTarget, type ReplyTarget } from "./message-actions"
import { timelineRows, type TimelineRow } from "./timeline-rows"

type History = "loading" | "loaded" | "failed"

// The sheet's `Modal` is its own window on Android: focused before it has slid away, the field gets no keyboard.
const AFTER_SHEET_MS = 350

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
    const [draft, setDraft] = useState("")
    const [actionsFor, setActionsFor] = useState<string | null>(null)
    const [replyingTo, setReplyingTo] = useState<ReplyTarget | null>(null)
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
                try {
                    await loadConversationUseCase({ idpUrl, accessToken }, conversationId, user, {
                        port: getDmPort(),
                        refreshList: refreshConversationList,
                        e2ee: getE2eePort(),
                        cache: getConversationCache(),
                    })
                    setHistory("loaded")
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
    const actionsOf = useCallback((message: CachedTimelineMessage) => messageActions(message, { canWrite: canReact }), [canReact])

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
    const openActions = useCallback((messageId: string) => {
        Keyboard.dismiss()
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
    const copyFromActions = useCallback(() => {
        setActionsFor(null)
        if (!actionsMessage || !actions?.copy) return
        setStringAsync(actionsMessage.content)
            .then(() => AccessibilityInfo.announceForAccessibility("Copied"))
            .catch((error: unknown) => warnE2ee(`copying ${actionsMessage.id}`, error))
    }, [actionsMessage, actions])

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
            setReplyingTo(replyTarget(message))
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
    const cancelReply = useCallback(() => setReplyingTo(null), [])
    const replyFromActions = useCallback(() => {
        setActionsFor(null)
        if (actionsMessage && takeReply(actionsMessage.id)) focusComposer(AFTER_SHEET_MS)
    }, [actionsMessage, takeReply, focusComposer])

    const scrollToNewest = useCallback(() => listRef.current?.scrollToOffset({ offset: 0, animated: true }), [listRef])

    const send = useCallback(() => {
        const { idpUrl, user } = useAppStore.getState()
        const content = draft.trim()
        if (!content || !route || !canWrite || !idpUrl || !user) return
        setDraft("")
        setReplyingTo(null)
        messageSends()
            .send(
                { ...route, content, replyTo: replyingTo && { ...replyingTo.to }, attachmentIds: [], attachmentKeys: [] },
                sendContext(idpUrl, user)
            )
            .catch((error: unknown) => warnE2ee(`sending to ${conversationId}`, error))
        scrollToNewest()
    }, [draft, route, canWrite, replyingTo, conversationId, scrollToNewest])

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
        myAddress: user?.address,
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
        retry,
        actionsOf,
        react,
        actions: actionsMessage &&
            actions && {
                messageId: actionsMessage.id,
                reactions: actions.react ? quickReactions(actionsMessage.reactions) : null,
                reply: actions.reply,
                copy: actions.copy,
            },
        openActions,
        closeActions,
        reactFromActions,
        copyFromActions,
        reply: replyingTo && { author: replyingTo.to.author, excerpt: replyingTo.excerpt },
        startReply,
        cancelReply,
        replyFromActions,
        back,
    }
}
