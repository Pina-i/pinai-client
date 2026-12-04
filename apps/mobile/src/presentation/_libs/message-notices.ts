import * as Notifications from "expo-notifications"
import { router } from "expo-router"
import { appVisibility } from "./app-visibility"
import { openConversationId } from "./open-conversation"

/** One notice per conversation: a new message's replaces the last. */
export function messageNoticeId(conversationId: string): string {
    return `message:${conversationId}`
}

/** The conversation is on screen: its notice has nothing more to tell. */
export function dismissConversationNotice(conversationId: string): void {
    void Notifications.dismissNotificationAsync(messageNoticeId(conversationId)).catch(() => undefined)
}

function tappedConversation(response: Notifications.NotificationResponse | null): string | null {
    const data = response?.notification.request.content.data
    return data?.kind === "message" && typeof data.conversationId === "string" ? data.conversationId : null
}

// The launch's response is both the last one and, as the listener comes, a new one: opened once.
let opened: string | null = null

/**
 * While this device is in: a message's notice tapped opens its conversation — one tapped before, the app starting, as
 * soon as the device is let in —, and the conversation on screen as the app comes back loses its notice. A sign-in
 * notice tapped only opens the app.
 */
export function keepMessageNotices(): () => void {
    const open = (response: Notifications.NotificationResponse | null): void => {
        const conversationId = tappedConversation(response)
        if (!response || !conversationId) return
        const key = `${response.notification.request.identifier}:${response.notification.date}`
        Notifications.clearLastNotificationResponse()
        if (opened === key) return
        opened = key
        if (openConversationId() === conversationId) return
        router.push({ pathname: "/conversation/[id]", params: { id: conversationId } })
    }
    open(Notifications.getLastNotificationResponse())
    const responses = Notifications.addNotificationResponseReceivedListener(open)
    const stopVisibility = appVisibility.onChange(() => {
        const conversationId = openConversationId()
        if (appVisibility.visible() && conversationId) dismissConversationNotice(conversationId)
    })
    return () => {
        responses.remove()
        stopVisibility()
    }
}
