import { describe, expect, it } from "vitest"
import { QUICK_REACTIONS, quickReactions, replyTarget } from "../src/presentation/pages/conversation/message-actions"

describe("quickReactions", () => {
    it("offers the six emojis, none marked on a message without reactions", () => {
        expect(quickReactions(undefined)).toEqual(QUICK_REACTIONS.map((emoji) => ({ emoji, reacted: false })))
    })

    it("marks only the emojis the user reacted with", () => {
        const marked = quickReactions([
            { emoji: "❤️", count: 2, reacted: true },
            { emoji: "👍", count: 3, reacted: false },
            { emoji: "🔥", count: 1, reacted: true },
        ])
        expect(marked.filter((q) => q.reacted).map((q) => q.emoji)).toEqual(["❤️"])
    })

    it("keeps the heart's variation selector, as the web sends it", () => {
        expect(QUICK_REACTIONS[1]).toBe("\u2764\uFE0F")
    })
})

describe("replyTarget", () => {
    const message = { id: "m1", author: "Mere", content: "  See you at the marae  " }

    it("carries the message's id, text and author as the send's replyTo", () => {
        expect(replyTarget(message).to).toEqual({ id: "m1", author: "Mere", content: "  See you at the marae  " })
    })

    it("shows the text, trimmed, as the excerpt", () => {
        expect(replyTarget(message).excerpt).toBe("See you at the marae")
    })

    it("names a photo sent alone, its text empty in the send as on the web", () => {
        const photo = {
            id: "m2",
            author: "Mere",
            content: "",
            attachments: [{ id: "a1", mime_type: "application/octet-stream", byte_size: 10, original_filename: "encrypted" }],
            attachmentKeys: { a1: { mime_type: "image/jpeg" } },
        } as unknown as Parameters<typeof replyTarget>[0]
        expect(replyTarget(photo)).toEqual({ to: { id: "m2", author: "Mere", content: "" }, excerpt: "📷 Photo" })
    })
})
