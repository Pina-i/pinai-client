import { useCallback, useState } from "react"
import { useAppStore } from "@/store/store"
import type { ApplicationMessage, EditBody } from "@pinai/domain/models/e2ee"
import { reactUseCase, type ReactionRoute } from "@pinai/domain/usecases/dm/react.usecase"
import { getDmPort, getE2eePort, getGroupPort } from "@/ioc"
import type { Message } from "@/lib/types"
import { awaitsResend } from "@pinai/domain/models/dm"
import { archivedEdit } from "@pinai/domain/models/history-archive"
import { conversationCache } from "@/presentation/_libs/conversation-cache"

/**
 * Decode a base64 string to bytes / encode bytes to base64. Same
 * helpers ride in the conversation viewmodel + WS hook; kept inline
 * here too rather than pulling a tiny utility module.
 */
function bytesToB64(bytes: Uint8Array): string {
    let s = ""
    for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i])
    return btoa(s)
}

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
    const updateMessageById = useAppStore((s) => s.updateMessageById)

    const currentDisplayName = user?.display_name ?? user?.preferred_username ?? ""
    const isOwn = message.author === currentDisplayName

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
        const trimmed = editInput.trim()
        if (!trimmed || !accessToken || !idpUrl) {
            // Without auth we can still reflect locally but not send.
            updateDmConversation(conversationKey, (msgs) =>
                msgs.map((m) =>
                    m.id === message.id ? { ...m, content: trimmed, edited: true } : m,
                ),
            )
            setIsEditing(false)
            setEditInput("")
            return
        }

        const previousContent = message.content

        // Optimistic update.
        updateDmConversation(conversationKey, (msgs) =>
            msgs.map((m) => (m.id === message.id ? { ...m, content: trimmed, edited: true } : m)),
        )
        setIsEditing(false)
        setEditInput("")

        // Encrypt the edit envelope and PATCH. The PATCH replaces
        // the row's `mls_ciphertext` and stamps `edited_at`; the
        // server pushes a `message_edited` event to peers, who
        // decrypt to recover `new_text`.
        const editMessage: ApplicationMessage<EditBody> = {
            version: 1,
            kind: "edit",
            body: { target_message_id: message.id, new_text: trimmed },
        }
        try {
            const ciphertext = await getE2eePort().encryptOutbound(conversationKey, editMessage)
            await getDmPort().editMessage(idpUrl, accessToken, message.id, bytesToB64(ciphertext))
            if (message.authorAddress) {
                getE2eePort().bufferEditForArchive(
                    conversationKey,
                    ciphertext,
                    archivedEdit(
                        { address: message.authorAddress, displayName: message.author },
                        new Date().toISOString(),
                        editMessage.body,
                    ),
                )
            }
        } catch (e) {
            // Rollback on failure.
            // eslint-disable-next-line no-console
            console.warn("Edit send failed; rolling back:", e)
            updateMessageById(message.id, (m) => ({ ...m, content: previousContent }))
        }
    }, [
        editInput,
        message,
        conversationKey,
        accessToken,
        idpUrl,
        updateDmConversation,
        updateMessageById,
    ])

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

    return {
        isOwn,
        isEditing,
        editInput,
        setEditInput,
        startEdit,
        cancelEdit,
        commitEdit,
        handleReaction,
        handleDelete,
        handleReply,
        retrySend,
        showRetry,
        canRetry,
        isUndelivered,
    }
}
