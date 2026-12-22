import { describe, expect, it } from "vitest"

import { replyQuote } from "@pinai/domain/models/reply-quote"

const photo = { id: "a1", mime_type: "application/octet-stream", byte_size: 10, original_filename: "encrypted" }
const photoKey = { mime_type: "image/webp", original_filename: "beach.webp" } as never

describe("replyQuote", () => {
    it("quotes a message's text", () => {
        expect(replyQuote({ id: "m1", author: "Bob", content: "kia ora" })).toEqual({
            id: "m1",
            author: "Bob",
            content: "kia ora",
        })
    })

    it("quotes a photo sent without text as a photo", () => {
        const message = { id: "m1", author: "Bob", content: "", attachments: [photo], attachmentKeys: { a1: photoKey } }

        expect(replyQuote(message).content).toBe("📷 Photo")
    })

    it("quotes a file sent without text by its name", () => {
        const file = { ...photo, id: "a2" }
        const key = { mime_type: "application/pdf", original_filename: "plan.pdf" } as never
        const message = { id: "m1", author: "Bob", content: "", attachments: [file], attachmentKeys: { a2: key } }

        expect(replyQuote(message).content).toBe("📎 plan.pdf")
    })

    it("quotes the text of a message that has both", () => {
        const message = { id: "m1", author: "Bob", content: "look", attachments: [photo], attachmentKeys: { a1: photoKey } }

        expect(replyQuote(message).content).toBe("look")
    })
})
