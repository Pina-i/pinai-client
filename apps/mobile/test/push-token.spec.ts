import { describe, expect, it, vi } from "vitest"
import { onNewToken } from "../src/presentation/_libs/push-token"

describe("onNewToken", () => {
    it("ends when registering reads the token again, as Expo's listener is told of each read", () => {
        const sync = vi.fn(() => {
            if (sync.mock.calls.length > 10) throw new Error("registering without end")
            listener({ data: "token-1" })
        })
        const listener = onNewToken(sync)

        listener({ data: "token-1" })

        expect(sync).toHaveBeenCalledTimes(1)
    })

    it("runs again for another token", () => {
        const sync = vi.fn()
        const listener = onNewToken(sync)

        for (const data of ["token-1", "token-1", "token-2", "token-2"]) listener({ data })

        expect(sync).toHaveBeenCalledTimes(2)
    })
})
