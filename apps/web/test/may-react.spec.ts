import { describe, expect, it } from "vitest"
import { mayReactTo } from "@pinai/domain/models/reaction"

describe("mayReactTo", () => {
    it("takes someone else's message, and the user's own once sent", () => {
        expect(mayReactTo({})).toBe(true)
        expect(mayReactTo({ status: "sent" })).toBe(true)
    })

    it("takes a copy read from its last edit alone", () => {
        expect(mayReactTo({ editOnly: true })).toBe(true)
    })

    it("refuses a send still under way or one that didn't arrive", () => {
        expect(mayReactTo({ status: "sending" })).toBe(false)
        expect(mayReactTo({ status: "failed" })).toBe(false)
        expect(mayReactTo({ status: "undelivered" })).toBe(false)
    })

    it("refuses a placeholder for a text this device couldn't decrypt", () => {
        expect(mayReactTo({ undecrypted: true })).toBe(false)
    })
})
