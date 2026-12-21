import { describe, expect, it } from "vitest"
import { QUICK_REACTIONS, quickReactions } from "../src/presentation/pages/conversation/message-actions"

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
