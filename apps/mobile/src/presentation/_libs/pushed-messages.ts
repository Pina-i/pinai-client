import type { ActorUri } from "@pinai/domain/models/e2ee"
import { actorUriToAddress } from "@pinai/domain/models/identity"
import { messageNotice, showsMessageNotice } from "@pinai/domain/models/message-notice"
import { receivePushedMessageUseCase } from "@pinai/domain/usecases/dm/receive-pushed-message.usecase"
import { loadUserSettingsUseCase } from "@pinai/domain/usecases/user-settings/load-user-settings.usecase"
import * as Notifications from "expo-notifications"
import * as TaskManager from "expo-task-manager"
import { Platform } from "react-native"
import { getConversationCache, getDmPort, getE2eePort, getUserSettingsStore, openAccountE2ee } from "@/ioc"
import { useAppStore } from "@/store/store"
import { appVisibility } from "./app-visibility"
import { conversationList } from "./conversation-list"
import { messageNoticeId } from "./message-notices"
import { MESSAGES_CHANNEL, ensureChannels } from "./push-notices"
import { sealedMessageOf } from "./pushed-data"
import { wakeSession } from "./session"
import { warnE2ee } from "./warn-e2ee"

const TASK = "pinai-pushed-message"

/**
 * A message pushed to this phone (`identity-provider/specs/push.md § 6`), the app killed, in the background or in
 * front: Android hands the data to this task, the bundle's top level run without its screens when the app was
 * killed. The account resumed, the message opened, decrypted and stored, then its notice — one per conversation,
 * replacing the last —, unless the app is in front or the conversation muted. The instance's sign-in notices come
 * with their words and show without it.
 */
TaskManager.defineTask<Notifications.NotificationTaskPayload>(TASK, async ({ data, error }) => {
    if (error) return
    const sealed = sealedMessageOf(data)
    if (!sealed) return
    try {
        await receivePushedMessage(sealed)
    } catch (e) {
        warnE2ee("receiving a pushed message", e)
    }
})

// Nothing is pushed to an iPhone for messages until it has a Notification Service Extension.
if (Platform.OS === "android") {
    Notifications.registerTaskAsync(TASK).catch((error: unknown) => warnE2ee("registering the pushed messages' task", error))
}

async function receivePushedMessage(sealed: string): Promise<void> {
    const account = await signedInAccount()
    if (!account) return
    openAccountE2ee(account.actorUri, warnE2ee)
    const cache = getConversationCache()
    const notice = await receivePushedMessageUseCase(
        sealed,
        {
            myAddress: account.address,
            session: account.session,
            groupNameOf: (id) => conversationList()?.rows.find((row) => row.id === id)?.groupName,
        },
        { e2ee: getE2eePort(), cache, dm: getDmPort() }
    )
    if (!notice.show) return
    // Written before the task ends: a killed app's process may go with it.
    await cache.saved([notice.conversationId]).catch((error: unknown) => warnE2ee("saving a pushed message", error))
    if (!showsMessageNotice(useAppStore.getState().notifications, notice.conversationId, appVisibility.visible(), Date.now())) return
    const { title, body } = messageNotice(notice)
    await ensureChannels()
    await Notifications.scheduleNotificationAsync({
        identifier: messageNoticeId(notice.conversationId),
        content: { title, body, data: { kind: "message", conversationId: notice.conversationId } },
        trigger: { channelId: MESSAGES_CHANNEL },
    })
}

/**
 * The account signed in on this phone, its session resumed when the app was killed. Out of reach, the account this
 * phone's settings last followed: its message still decrypts, without a catch-up.
 */
async function signedInAccount(): Promise<{
    actorUri: ActorUri
    address: string
    session: { idpUrl: string; accessToken: string } | null
} | null> {
    await wakeSession()
    const { idpUrl, accessToken, user } = useAppStore.getState()
    if (!idpUrl) return null
    if (user && accessToken) return { actorUri: user.actor_uri, address: user.address, session: { idpUrl, accessToken } }
    const owner = loadUserSettingsUseCase(getUserSettingsStore()).account.owner
    if (!owner) return null
    return { actorUri: owner as ActorUri, address: actorUriToAddress(owner), session: null }
}
