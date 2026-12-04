import type { NotificationResponse, NotificationTaskPayload } from "expo-notifications"
import { describe, expect, it } from "vitest"
import { sealedMessageOf } from "../src/presentation/_libs/pushed-data"

const received = (data: Record<string, unknown>): NotificationTaskPayload => ({ notification: null, data })

describe("sealedMessageOf", () => {
    it("reads the seal from the JSON Android hands over as dataString", () => {
        const body = JSON.stringify({ kind: "message", sealed: "c2VhbGVk" })

        expect(sealedMessageOf(received({ body, dataString: body, experienceId: "@pinai/mobile" }))).toBe("c2VhbGVk")
    })

    it("reads it from the data itself too", () => {
        expect(sealedMessageOf(received({ kind: "message", sealed: "c2VhbGVk" }))).toBe("c2VhbGVk")
    })

    it("is nothing for a sign-in notice, a seal that isn't text, broken JSON or a tap", () => {
        expect(sealedMessageOf(received({ dataString: JSON.stringify({ kind: "device_waiting" }) }))).toBeNull()
        expect(sealedMessageOf(received({ dataString: JSON.stringify({ kind: "message", sealed: 3 }) }))).toBeNull()
        expect(sealedMessageOf(received({ dataString: "{" }))).toBeNull()
        expect(sealedMessageOf({ actionIdentifier: "expo.modules.notifications.actions.DEFAULT" } as NotificationResponse)).toBeNull()
    })
})
