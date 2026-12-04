import { noticePreview } from "../../models/message-notice"
import type { PushedMessage } from "../../models/pushed-message"
import { liveMessageOf, type LiveMessage } from "../../models/received-message"
import type { CachedTimelineMessage } from "../../ports/conversation-cache.port"
import type { IDmPort } from "../../ports/dm.port"
import type { IE2eePort } from "../../ports/e2ee.port"
import { receiveMessageUseCase, type ReceiveDeps } from "./receive-message.usecase"

export interface PushedMessageContext {
    myAddress: string | undefined
    /** Without one the message is still decrypted; only a catch-up and a message pushed as its ids need it. */
    session: { idpUrl: string; accessToken: string } | null
    /** A group's name as the phone holds it: a message pushed as its ids carries none. */
    groupNameOf?: (conversationId: string) => string | null | undefined
}

export interface PushedMessageDeps<M> extends ReceiveDeps<M> {
    e2ee: ReceiveDeps<M>["e2ee"] & Pick<IE2eePort, "openPushedMessage">
    dm: Pick<IDmPort, "readMessage">
}

/** What the notice says, once the message is held; nothing to show for a push that didn't open, a reaction, an edit. */
export type PushedNotice =
    | { show: false }
    | { show: true; conversationId: string; senderName: string; groupName?: string; preview: string | null }

const NOTHING: PushedNotice = { show: false }

/**
 * A message pushed to a phone: opened under its HPKE key, read through the one-message route when it came as its ids,
 * then received as the socket's are — decrypted once, stored, archived. What the notice needs comes from what is held,
 * so one the socket brought first is told the same.
 */
export async function receivePushedMessageUseCase<M extends CachedTimelineMessage>(
    sealed: string,
    context: PushedMessageContext,
    deps: PushedMessageDeps<M>,
): Promise<PushedNotice> {
    const opened = await deps.e2ee.openPushedMessage(sealed)
    if (!opened) return NOTHING
    const live = opened.kind === "message" ? opened.message : await readMessage(opened, context, deps)
    if (!live) return NOTHING
    const arrival = await receiveMessageUseCase(live, { myAddress: context.myAddress, catchUp: context.session ?? undefined }, deps)
    if (arrival.kind !== "message" || arrival.mine) return NOTHING
    const conversationId = live.conversation_id
    const held = (await deps.cache.read(conversationId)).messages.find((m) => m.id === live.message_id)
    if (!held) return NOTHING
    const groupName = (opened.kind === "message" ? opened.groupName : null) ?? context.groupNameOf?.(conversationId) ?? null
    return {
        show: true,
        conversationId,
        senderName: held.author,
        ...(groupName ? { groupName } : {}),
        preview: noticePreview(held),
    }
}

async function readMessage(
    ref: Extract<PushedMessage, { kind: "message-ref" }>,
    context: PushedMessageContext,
    deps: Pick<PushedMessageDeps<unknown>, "dm">,
): Promise<LiveMessage | null> {
    if (!context.session) return null
    try {
        const row = await deps.dm.readMessage(context.session.idpUrl, context.session.accessToken, ref.conversationId, ref.messageId)
        return row.id === ref.messageId && row.conversation_id === ref.conversationId ? liveMessageOf(row) : null
    } catch {
        return null
    }
}
