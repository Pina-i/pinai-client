import { bytesBase64 } from "../../models/bytes"
import type { ApplicationMessage, EditBody } from "../../models/e2ee"
import { archivedEdit } from "../../models/history-archive"
import { isOwnMessage } from "../../models/own-messages"
import type { CachedTimelineMessage, IConversationCache } from "../../ports/conversation-cache.port"
import type { IDmPort } from "../../ports/dm.port"
import type { IE2eePort } from "../../ports/e2ee.port"
import { withMessage } from "./receive-message.usecase"

export interface MessageEdit {
    conversationId: string
    messageId: string
    text: string
}

export interface EditContext {
    /** The user: only their own messages are edited. */
    me: { address: string }
    session: { idpUrl: string; accessToken: string } | null
}

export interface EditDeps<M> {
    e2ee: Pick<IE2eePort, "encryptOutbound" | "bufferEditForArchive">
    dm: Pick<IDmPort, "editMessage">
    cache: IConversationCache<M>
    report?: (error: unknown) => void
}

/** `failed`: the message shows its text as before, for a screen to offer the typed text again. */
export type EditOutcome = "sent" | "unchanged" | "failed"

/**
 * The user's message edited: its new text shown at once, encrypted, sent in place of the old (`PATCH`, peers told by
 * `message_edited`) and archived; a failure puts the text back.
 */
export async function editMessageUseCase<M extends CachedTimelineMessage>(
    edit: MessageEdit,
    context: EditContext,
    deps: EditDeps<M>,
): Promise<EditOutcome> {
    const { conversationId, messageId } = edit
    const text = edit.text.trim()
    const held = (await deps.cache.read(conversationId)).messages.find((m) => m.id === messageId)
    if (!held || !isOwnMessage(held, context.me.address)) return "unchanged"
    if (!text || text === held.content) return "unchanged"
    const { session } = context
    if (!session) return "failed"

    await deps.cache.update(conversationId, (t) => withMessage(t, messageId, (m) => editedHere(m, text)))
    const message: ApplicationMessage<EditBody> = {
        version: 1,
        kind: "edit",
        body: { target_message_id: messageId, new_text: text },
    }
    try {
        const ciphertext = await deps.e2ee.encryptOutbound(conversationId, message)
        await deps.dm.editMessage(session.idpUrl, session.accessToken, messageId, bytesBase64(ciphertext))
        deps.e2ee.bufferEditForArchive(
            conversationId,
            ciphertext,
            archivedEdit({ address: context.me.address, displayName: held.author }, new Date().toISOString(), message.body),
        )
        return "sent"
    } catch (error) {
        deps.report?.(error)
        // A later edit that landed meanwhile stays.
        await deps.cache.update(conversationId, (t) => withMessage(t, messageId, (m) => (m.content === text ? asBefore(m, held) : m)))
        return "failed"
    }
}

// Of unknown time, as `editedSince` reads it: its row's edit is this device's own, whose ciphertext never decrypts here.
function editedHere<M extends CachedTimelineMessage>(message: M, text: string): M {
    const edited = { ...message, content: text, edited: true }
    delete edited.editedAt
    return edited
}

function asBefore<M extends CachedTimelineMessage>(message: M, before: M): M {
    const restored = { ...message, content: before.content }
    if (before.edited === undefined) delete restored.edited
    else restored.edited = before.edited
    if (before.editedAt === undefined) delete restored.editedAt
    else restored.editedAt = before.editedAt
    return restored
}
