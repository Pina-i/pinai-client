/**
 * A new message's notice on a phone (`identity-provider/specs/push.md § 6`): its words, and whether it shows. Only
 * what this device decrypted is said; a message it couldn't read is "New message", never a guess.
 */

import { UNDECRYPTABLE_TEXT, type Attachment } from "./dm"
import type { AttachmentBlobKey } from "./e2ee"
import { isImageAttachment } from "./image-preview"
import { isConversationMuted, notificationsAt } from "./mute"
import type { NotificationSettings } from "./user-settings"

export const UNREAD_NOTICE_BODY = "New message"

/** What a held message gives a notice to say: its text, else its attachments; `null` when it wasn't decrypted. */
export function noticePreview(message: {
    content: string
    undecrypted?: true
    attachments?: readonly Attachment[]
    attachmentKeys?: Readonly<Record<string, AttachmentBlobKey>>
}): string | null {
    if (message.undecrypted) return null
    const text = message.content.trim()
    if (text && text !== UNDECRYPTABLE_TEXT) return text
    const attachments = message.attachments ?? []
    if (attachments.length === 0) return null
    const keys = message.attachmentKeys ?? {}
    if (attachments.every((a) => isImageAttachment(a, keys[a.id]))) {
        return attachments.length === 1 ? "📷 Photo" : `📷 ${attachments.length} photos`
    }
    if (attachments.length > 1) return `📎 ${attachments.length} files`
    // The IdP only ever holds "encrypted": the real name rides in the key.
    const name = keys[attachments[0].id]?.original_filename
    return `📎 ${name ?? "File"}`
}

/** A group's notice names it beside its sender: "Bob · Hikers"; a DM's, or a group whose name isn't known, "Bob". */
export function messageNotice(notice: { senderName: string; groupName?: string; preview: string | null }): {
    title: string
    body: string
} {
    return {
        title: notice.groupName ? `${notice.senderName} · ${notice.groupName}` : notice.senderName,
        body: notice.preview ?? UNREAD_NOTICE_BODY,
    }
}

/** Never in front — the app shows what came —, nor for a conversation muted, on its own or by "mute all". */
export function showsMessageNotice(
    notifications: NotificationSettings,
    conversationId: string,
    inFront: boolean,
    now: number,
): boolean {
    return !inFront && !isConversationMuted(notificationsAt(notifications, now), conversationId)
}
