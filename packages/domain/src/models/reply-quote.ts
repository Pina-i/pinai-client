import type { Attachment } from "./dm"
import type { AttachmentBlobKey } from "./e2ee"
import { noticePreview } from "./message-notice"

export interface ReplyQuote {
    id: string
    author: string
    content: string
}

/** What a reply quotes of its message: its text, else what its attachments are ("📷 Photo"), as its notice says it. */
export function replyQuote(message: {
    id: string
    author: string
    content: string
    undecrypted?: true
    attachments?: readonly Attachment[]
    attachmentKeys?: Readonly<Record<string, AttachmentBlobKey>>
}): ReplyQuote {
    return { id: message.id, author: message.author, content: noticePreview(message) ?? message.content }
}
