import type { AttachmentBlobKey } from "@pinai/domain/models/e2ee"
import { describe, expect, it } from "vitest"
import { messageImages } from "../src/presentation/pages/conversation/message-images"

function key(id: string, mime_type: string): AttachmentBlobKey {
    return { id, key: new Uint8Array(32), nonce: new Uint8Array(12), original_filename: `${id}.bin`, mime_type, byte_size: 10 }
}

describe("messageImages", () => {
    it("keeps the images in the order the message carried them, a GIF among them", () => {
        const message = {
            attachments: [
                { id: "b", mime_type: "application/octet-stream" },
                { id: "doc", mime_type: "application/octet-stream" },
                { id: "a", mime_type: "application/octet-stream" },
            ],
            attachmentKeys: { a: key("a", "image/jpeg"), b: key("b", "image/gif"), doc: key("doc", "application/pdf") },
        }
        expect(messageImages(message).map((k) => k.id)).toEqual(["b", "a"])
    })

    it("leaves out an attachment whose key the message didn't bring", () => {
        expect(messageImages({ attachments: [{ id: "a", mime_type: "image/png" }] })).toEqual([])
        expect(messageImages({})).toEqual([])
    })
})
