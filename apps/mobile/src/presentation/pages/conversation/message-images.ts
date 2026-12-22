import type { Attachment } from "@pinai/domain/models/dm"
import type { AttachmentBlobKey } from "@pinai/domain/models/e2ee"
import { isImageAttachment } from "@pinai/domain/models/image-preview"

interface WithAttachments {
    attachments?: Pick<Attachment, "id" | "mime_type">[]
    attachmentKeys?: Readonly<Record<string, AttachmentBlobKey>>
}

/** A message's images in the order it carried them, each by the key that opens it: what the viewer pages through. */
export function messageImages(message: WithAttachments): AttachmentBlobKey[] {
    return (message.attachments ?? []).flatMap((attachment) => {
        const key = message.attachmentKeys?.[attachment.id]
        return key && isImageAttachment(attachment, key) ? [key] : []
    })
}
