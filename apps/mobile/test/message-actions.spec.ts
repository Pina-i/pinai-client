import { describe, expect, it } from "vitest"
import {
    messageActions,
    offersActions,
    ownReactions,
    QUICK_REACTIONS,
    quickReactions,
    replyTarget,
} from "../src/presentation/pages/conversation/message-actions"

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

describe("ownReactions", () => {
    it("lists the emojis the user reacted with, the full picker's marks", () => {
        expect(
            ownReactions([
                { emoji: "❤️", count: 2, reacted: true },
                { emoji: "👍", count: 3, reacted: false },
                { emoji: "🔥", count: 1, reacted: true },
                { emoji: "🌺", count: 0, reacted: true },
            ])
        ).toEqual(["❤️", "🔥"])
        expect(ownReactions(undefined)).toEqual([])
    })
})

describe("replyTarget", () => {
    const message = { id: "m1", author: "Mere", content: "  See you at the marae  " }

    it("carries the message's id, author and quote as the send's replyTo", () => {
        expect(replyTarget(message).to).toEqual({ id: "m1", author: "Mere", content: "See you at the marae" })
    })

    it("shows the text, trimmed, as the excerpt", () => {
        expect(replyTarget(message).excerpt).toBe("See you at the marae")
    })

    it("quotes a photo sent alone as a photo, in the send too", () => {
        const photo = {
            id: "m2",
            author: "Mere",
            content: "",
            attachments: [{ id: "a1", mime_type: "application/octet-stream", byte_size: 10, original_filename: "encrypted" }],
            attachmentKeys: { a1: { mime_type: "image/jpeg" } },
        } as unknown as Parameters<typeof replyTarget>[0]
        expect(replyTarget(photo)).toEqual({ to: { id: "m2", author: "Mere", content: "📷 Photo" }, excerpt: "📷 Photo" })
    })
})

describe("messageActions", () => {
    const me = "mere@aotearoa.nz"
    const text = { content: "Kia ora", authorAddress: "kai@aotearoa.nz" }
    const mine = { ...text, authorAddress: me }

    it("offers the emojis, Reply and Copy text on a message read here where the user can write", () => {
        expect(messageActions(text, { canWrite: true, myAddress: me })).toEqual({ react: true, reply: true, edit: false, copy: true })
    })

    it("keeps only Copy text where the user can't write, a group they were removed from", () => {
        const actions = messageActions(text, { canWrite: false, myAddress: me })
        expect(actions).toEqual({ react: false, reply: false, edit: false, copy: true })
        expect(offersActions(actions)).toBe(true)
    })

    it("keeps only Copy text on a send under way or one that didn't arrive", () => {
        for (const status of ["sending", "failed", "undelivered"] as const) {
            expect(messageActions({ ...text, status }, { canWrite: true, myAddress: me })).toEqual({
                react: false,
                reply: false,
                edit: false,
                copy: true,
            })
        }
    })

    it("offers nothing on a placeholder for a text not decrypted", () => {
        const actions = messageActions({ ...text, undecrypted: true }, { canWrite: true, myAddress: me })
        expect(offersActions(actions)).toBe(false)
    })

    it("offers Edit on the user's own text where they can write", () => {
        expect(messageActions(mine, { canWrite: true, myAddress: me }).edit).toBe(true)
        expect(messageActions(mine, { canWrite: false, myAddress: me }).edit).toBe(false)
        expect(messageActions({ ...mine, status: "sending" }, { canWrite: true, myAddress: me }).edit).toBe(false)
        expect(messageActions({ ...mine, content: "" }, { canWrite: true, myAddress: me }).edit).toBe(false)
    })

    it("copies nothing from a message without text, a photo sent alone", () => {
        expect(messageActions({ content: " " }, { canWrite: true, myAddress: me }).copy).toBe(false)
        expect(offersActions(messageActions({ content: "", status: "failed" }, { canWrite: true, myAddress: me }))).toBe(false)
    })
})
