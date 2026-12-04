import type { NotificationTaskPayload } from "expo-notifications"

/**
 * The seal a pushed message's data carries (`identity-provider/specs/push.md § 5`), `null` for anything else — a
 * sign-in notice's, a tap. Expo's relay sends the push's `data` as JSON in the message's `body`, which Android hands
 * the task as `dataString`.
 */
export function sealedMessageOf(payload: NotificationTaskPayload): string | null {
    if ("actionIdentifier" in payload) return null
    let data: unknown = payload.data
    if (typeof payload.data?.dataString === "string") {
        try {
            data = JSON.parse(payload.data.dataString)
        } catch {
            return null
        }
    }
    const { kind, sealed } = (data ?? {}) as { kind?: unknown; sealed?: unknown }
    return kind === "message" && typeof sealed === "string" ? sealed : null
}
