import { bytesBase64 } from "../../models/bytes"
import type { DirectMessage } from "../../models/dm"
import type { ApplicationMessage, ReactionBody } from "../../models/e2ee"
import { archivedReaction } from "../../models/history-archive"
import { foldReaction, mayReactTo, type ReactionApplication } from "../../models/reaction"
import type { CachedTimelineMessage, IConversationCache } from "../../ports/conversation-cache.port"
import type { IDmPort } from "../../ports/dm.port"
import type { IE2eePort } from "../../ports/e2ee.port"
import type { IGroupPort } from "../../ports/group.port"
import { inConversationTurn } from "./conversation-turn.usecase"

/**
 * A reaction is one more MLS application message, so it takes the same transport as text: `POST /api/dm` would file
 * a group's reaction in the 1:1 with one member, where its group ciphertext cannot decrypt.
 */
export type ReactionRoute = { kind: "group" } | { kind: "dm"; recipientAddress: string }

export interface Reaction {
    conversationId: string
    messageId: string
    emoji: string
}

export interface ReactContext {
    /** The user, as their own reactions name them. */
    me: { address: string; name: string }
    /** `null` while a DM's other member isn't known. */
    route: ReactionRoute | null
    session: { idpUrl: string; accessToken: string } | null
}

export interface ReactDeps<M> {
    e2ee: Pick<IE2eePort, "encryptOutbound" | "bufferForArchive">
    dm: Pick<IDmPort, "sendMessage">
    group: Pick<IGroupPort, "sendGroupMessage">
    cache: IConversationCache<M>
    /** A reaction's local id, under which it is shown until the IdP's comes. */
    newId: () => string
    report?: (error: unknown) => void
}

export type ReactionOutcome = "sent" | "unsent" | "failed"

/**
 * The user's reaction with `emoji` added, or taken back when they reacted with it already: shown at once, encrypted,
 * sent and archived under the IdP's row; a failure takes it back.
 */
export async function reactUseCase<M extends CachedTimelineMessage>(
    reaction: Reaction,
    context: ReactContext,
    deps: ReactDeps<M>,
): Promise<ReactionOutcome> {
    const { conversationId, messageId, emoji } = reaction
    const { route, session } = context
    // Never encrypted without a way to send it: a ciphertext not sent leaves the members' MLS counters behind for good.
    if (!route || !session) return "unsent"
    const held = (await deps.cache.read(conversationId)).messages.find((m) => m.id === messageId)
    if (!held || !mayReactTo(held)) return "unsent"
    const op = held.reactions?.find((r) => r.emoji === emoji)?.reacted ? "remove" : "add"
    const application = (change: "add" | "remove"): ReactionApplication => ({
        reaction_message_id: deps.newId(),
        target_message_id: messageId,
        reactor_address: context.me.address,
        emoji,
        op: change,
    })
    await fold(deps.cache, conversationId, application(op))

    const message: ApplicationMessage<ReactionBody> = {
        version: 1,
        kind: "reaction",
        body: { target_message_id: messageId, emoji, op },
    }
    try {
        // In the conversation's turn until the IdP's id is recorded: its echo, which can beat the answer, then waits
        // and is known as this device's own (`isHeldHere`), never decrypted.
        await inConversationTurn(deps.cache, conversationId, async () => {
            const ciphertext = await deps.e2ee.encryptOutbound(conversationId, message)
            const stored = await send(route, conversationId, session, bytesBase64(ciphertext), deps)
            await deps.cache.update(conversationId, (t) =>
                t.appliedReactionIds[stored.id] ? t : { ...t, appliedReactionIds: { ...t.appliedReactionIds, [stored.id]: true } },
            )
            deps.e2ee.bufferForArchive(
                conversationId,
                stored.id,
                archivedReaction({ address: context.me.address, displayName: context.me.name }, stored.created_at, message.body),
            )
        })
        return "sent"
    } catch (error) {
        deps.report?.(error)
        await fold(deps.cache, conversationId, application(inverse(op)))
        return "failed"
    }
}

function send<M>(
    route: ReactionRoute,
    conversationId: string,
    session: { idpUrl: string; accessToken: string },
    mlsCiphertext: string,
    deps: ReactDeps<M>,
): Promise<DirectMessage> {
    if (route.kind === "group") {
        return deps.group.sendGroupMessage(session.idpUrl, session.accessToken, conversationId, mlsCiphertext)
    }
    return deps.dm.sendMessage(session.idpUrl, session.accessToken, route.recipientAddress, mlsCiphertext)
}

function fold<M extends CachedTimelineMessage>(
    cache: IConversationCache<M>,
    conversationId: string,
    application: ReactionApplication,
): Promise<void> {
    return cache.update(conversationId, (t) => {
        const folded = foldReaction(t.messages, t.appliedReactionIds, application, true)
        if (!folded) return t
        return { ...t, messages: folded.messages ?? t.messages, appliedReactionIds: folded.appliedReactionIds }
    })
}

function inverse(op: "add" | "remove"): "add" | "remove" {
    return op === "add" ? "remove" : "add"
}
