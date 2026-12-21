import { useCallback, useState } from "react"
import { useAppStore } from "@/store/store"
import { editMessageUseCase } from "@pinai/domain/usecases/dm/edit-message.usecase"
import { reactUseCase, type ReactionRoute } from "@pinai/domain/usecases/dm/react.usecase"
import { getDmPort, getE2eePort, getGroupPort } from "@/ioc"
import type { Message } from "@/lib/types"
import { awaitsResend } from "@pinai/domain/models/dm"
import { isOwnMessage, mayEdit } from "@pinai/domain/models/own-messages"
import { mayReactTo } from "@pinai/domain/models/reaction"
import { conversationCache } from "@/presentation/_libs/conversation-cache"

export function useMessageItemViewModel(
    message: Message,
    conversationKey: string,
    recipientAddress: string,
    isGroup: boolean,
    onReply: (messageId: string) => void,
    onRetry: (messageId: string) => void,
    canResend: (message: Message) => boolean,
) {
    const user = useAppStore((s) => s.user)
    const accessToken = useAppStore((s) => s.accessToken)
    const idpUrl = useAppStore((s) => s.idpUrl)
    const updateDmConversation = useAppStore((s) => s.updateDmConversation)

    const currentDisplayName = user?.display_name ?? user?.preferred_username ?? ""
    const isOwn = isOwnMessage(message, user?.address)

    // ─── Edit state ───────────────────────────────────────────────────────────

    const [isEditing, setIsEditing] = useState(false)
    const [editInput, setEditInput] = useState("")

    const startEdit = useCallback(() => {
        setEditInput(message.content)
        setIsEditing(true)
    }, [message.content])

    const cancelEdit = useCallback(() => {
        setIsEditing(false)
        setEditInput("")
    }, [])

    const commitEdit = useCallback(async () => {
        const text = editInput
        setIsEditing(false)
        setEditInput("")
        if (!user) return
        await editMessageUseCase(
            { conversationId: conversationKey, messageId: message.id, text },
            { me: { address: user.address }, session: accessToken && idpUrl ? { idpUrl, accessToken } : null },
            {
                e2ee: getE2eePort(),
                dm: getDmPort(),
                cache: conversationCache,
                // eslint-disable-next-line no-console
                report: (error) => console.warn("Edit send failed; rolling back:", error),
            },
        )
    }, [editInput, user, message.id, conversationKey, accessToken, idpUrl])

    // ─── Reaction ─────────────────────────────────────────────────────────────

    const handleReaction = useCallback(
        async (emoji: string) => {
            if (!user) return
            // A 1:1's address comes from the conversation page: the conversation list may not hold it yet.
            const route: ReactionRoute | null = isGroup
                ? { kind: "group" }
                : recipientAddress
                  ? { kind: "dm", recipientAddress }
                  : null
            await reactUseCase(
                { conversationId: conversationKey, messageId: message.id, emoji },
                {
                    me: { address: user.address, name: currentDisplayName },
                    route,
                    session: accessToken && idpUrl ? { idpUrl, accessToken } : null,
                },
                {
                    e2ee: getE2eePort(),
                    dm: getDmPort(),
                    group: getGroupPort(),
                    cache: conversationCache,
                    newId: () => crypto.randomUUID(),
                    // eslint-disable-next-line no-console
                    report: (error) => console.warn("Reaction send failed; taken back:", error),
                },
            )
        },
        [user, currentDisplayName, message.id, conversationKey, recipientAddress, isGroup, accessToken, idpUrl],
    )

    // ─── Delete ───────────────────────────────────────────────────────────────

    const handleDelete = useCallback(() => {
        updateDmConversation(conversationKey, (msgs) => msgs.filter((m) => m.id !== message.id))
    }, [message.id, conversationKey, updateDmConversation])

    // ─── Reply ────────────────────────────────────────────────────────────────

    const handleReply = useCallback(() => {
        onReply(message.id)
    }, [message.id, onReply])

    // ─── Retry (for status: "failed" / "undelivered") ─────────────────────────

    const retrySend = useCallback(() => {
        onRetry(message.id)
    }, [message.id, onRetry])

    // Hidden once an undelivered message was sent again; disabled when this
    // device never had the plaintext to resend.
    const showRetry = awaitsResend(message)
    const canRetry = showRetry && canResend(message)
    const isUndelivered = message.status === "failed" || message.status === "undelivered"
    const canReact = mayReactTo(message)
    const canEdit = mayEdit(message, user?.address)

    return {
        isOwn,
        isEditing,
        editInput,
        setEditInput,
        startEdit,
        cancelEdit,
        commitEdit,
        handleReaction,
        canReact,
        canEdit,
        handleDelete,
        handleReply,
        retrySend,
        showRetry,
        canRetry,
        isUndelivered,
    }
}
