import { describe, expect, it } from "vitest"
import { mayEdit } from "@pinai/domain/models/own-messages"

const me = "mere@aotearoa.nz"
const mine = { authorAddress: me, content: "Kia ora" }

describe("mayEdit", () => {
    it("takes the user's own text once sent", () => {
        expect(mayEdit(mine, me)).toBe(true)
        expect(mayEdit({ ...mine, status: "sent" }, me)).toBe(true)
    })

    it("refuses someone else's message, even under the same name", () => {
        expect(mayEdit({ ...mine, authorAddress: "mere@elsewhere.nz" }, me)).toBe(false)
        expect(mayEdit(mine, null)).toBe(false)
    })

    it("refuses a send still under way or one that didn't arrive", () => {
        expect(mayEdit({ ...mine, status: "sending" }, me)).toBe(false)
        expect(mayEdit({ ...mine, status: "failed" }, me)).toBe(false)
        expect(mayEdit({ ...mine, status: "undelivered" }, me)).toBe(false)
    })

    it("refuses a placeholder for a text this device couldn't decrypt", () => {
        expect(mayEdit({ ...mine, undecrypted: true }, me)).toBe(false)
    })

    it("refuses a message without text, a photo sent alone", () => {
        expect(mayEdit({ ...mine, content: "" }, me)).toBe(false)
        expect(mayEdit({ ...mine, content: "  " }, me)).toBe(false)
    })
})
