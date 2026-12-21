import { describe, expect, it } from "vitest"
import { composerReducer, EMPTY_COMPOSER, type ComposerState } from "../src/presentation/pages/conversation/composer-state"
import type { ReplyTarget } from "../src/presentation/pages/conversation/message-actions"

const target: ReplyTarget = { to: { id: "m1", author: "Mere", content: "Kia ora" }, excerpt: "Kia ora" }
const typed: ComposerState = { ...EMPTY_COMPOSER, draft: "half a thought" }

describe("composerReducer", () => {
    it("fills the field with the message's text, the draft kept aside", () => {
        const editing = composerReducer(typed, { type: "edit", messageId: "m2", text: "See you" })
        expect(editing).toEqual({
            draft: "See you",
            replyingTo: null,
            editing: { messageId: "m2", draftAside: "half a thought", failed: false },
        })
    })

    it("gives the draft back when the edit ends", () => {
        const editing = composerReducer(typed, { type: "edit", messageId: "m2", text: "See you" })
        const typedOver = composerReducer(editing, { type: "type", text: "See you soon" })
        expect(composerReducer(typedOver, { type: "leaveEdit" })).toEqual(typed)
    })

    it("keeps the first draft aside when another edit replaces this one", () => {
        const first = composerReducer(typed, { type: "edit", messageId: "m2", text: "See you" })
        const second = composerReducer(first, { type: "edit", messageId: "m3", text: "Ka pai" })
        expect(second.editing).toEqual({ messageId: "m3", draftAside: "half a thought", failed: false })
        expect(composerReducer(second, { type: "leaveEdit" }).draft).toBe("half a thought")
    })

    it("drops a reply as an edit starts, and an edit as a reply starts, the draft back", () => {
        const replying = composerReducer(typed, { type: "reply", target })
        const editing = composerReducer(replying, { type: "edit", messageId: "m2", text: "See you" })
        expect(editing.replyingTo).toBeNull()
        const replyingAgain = composerReducer(editing, { type: "reply", target })
        expect(replyingAgain).toEqual({ draft: "half a thought", replyingTo: target, editing: null })
    })

    it("leaves the draft as it is when a reply starts", () => {
        expect(composerReducer(typed, { type: "reply", target })).toEqual({ ...typed, replyingTo: target })
    })

    it("comes back to a failed edit with the text typed, marked failed until it ends", () => {
        const failed = composerReducer(typed, { type: "edit", messageId: "m2", text: "See you soon", failed: true })
        expect(failed.draft).toBe("See you soon")
        expect(failed.editing?.failed).toBe(true)
        expect(composerReducer(failed, { type: "leaveEdit" })).toEqual(typed)
    })

    it("empties the field and drops the reply once sent", () => {
        const replying = composerReducer(typed, { type: "reply", target })
        expect(composerReducer(replying, { type: "sent" })).toEqual(EMPTY_COMPOSER)
    })

    it("changes nothing when leaving an edit that isn't there", () => {
        expect(composerReducer(typed, { type: "leaveEdit" })).toBe(typed)
    })
})
