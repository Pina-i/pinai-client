import { ARCHIVE_CLOCK_SLACK_MS, archiveLookDelay, archivedReactions, restoredMessages, type ArchivedEntry } from "../../models/history-archive"
import { foldReaction } from "../../models/reaction"
import type { CachedTimelineMessage, ConversationTimeline, IConversationCache } from "../../ports/conversation-cache.port"
import type { IE2eePort } from "../../ports/e2ee.port"
import { withRestored } from "../e2ee/apply-restored-history.usecase"
import type { UnreadRow } from "./load-conversation.usecase"
import type { ReadSession } from "./mark-conversation-read.usecase"

export interface FillFromArchiveDeps<M> {
    e2ee: Pick<IE2eePort, "archivedSince">
    cache: IConversationCache<M>
    now?: () => number
}

type Look = { count: number; at: number }

// By the device's core, so an account's looks end with it.
const looks = new WeakMap<object, Map<string, Look>>()

/**
 * The messages of a conversation this device can't read — written before it was in, their keys gone — read from the
 * account's archive, where another of its devices put them: the placeholders held, and the history rows `unread` that
 * its load left out. One not there is looked for again after `archiveLookDelay`. Nothing on a device without the words.
 */
export async function fillFromArchiveUseCase<M extends CachedTimelineMessage>(
    session: ReadSession,
    conversationId: string,
    myAddress: string | undefined,
    unread: readonly UnreadRow[],
    deps: FillFromArchiveDeps<M>,
): Promise<void> {
    const now = (deps.now ?? Date.now)()
    const looked = looks.get(deps.e2ee) ?? new Map<string, Look>()
    looks.set(deps.e2ee, looked)
    const { messages } = await deps.cache.read(conversationId)
    const held = new Set(messages.map((m) => m.id))
    const due = [...messages.filter((m) => m.undecrypted), ...unread.filter((row) => !held.has(row.id))].filter(({ id }) => {
        const last = looked.get(id)
        return !last || now - last.at >= archiveLookDelay(last.count)
    })
    if (due.length === 0) return

    // Counted before the read, so a second opening meanwhile doesn't read it all again.
    const before = due.map(({ id }) => [id, looked.get(id)] as const)
    for (const [id, last] of before) looked.set(id, { count: (last?.count ?? 0) + 1, at: now })
    const forget = () => {
        for (const [id, last] of before) {
            if (last) looked.set(id, last)
            else looked.delete(id)
        }
    }
    const since = Math.min(...due.map((m) => Date.parse(m.createdAt))) - ARCHIVE_CLOCK_SLACK_MS
    let entries: ArchivedEntry[] | null
    try {
        entries = await deps.e2ee.archivedSince(session.idpUrl, session.accessToken, conversationId, since)
    } catch (error) {
        forget()
        throw error
    }
    if (!entries) return forget()
    const read = entries
    const wanted = new Set(due.map(({ id }) => id))
    if (!read.some((entry) => wanted.has(entry.id))) return
    await deps.cache.update(conversationId, (timeline) => withFilled(timeline, read, wanted, myAddress, (m) => deps.cache.toCached(m)))
}

/** `wanted`'s messages from the archive's `entries`, and only those; a placeholder that was a reaction goes onto its message. */
function withFilled<M extends CachedTimelineMessage>(
    held: ConversationTimeline<M>,
    entries: readonly ArchivedEntry[],
    wanted: ReadonlySet<string>,
    myAddress: string | undefined,
    toCached: IConversationCache<M>["toCached"],
): ConversationTimeline<M> {
    const heldIds = new Set(held.messages.map((m) => m.id))
    const texts = restoredMessages(entries).filter((m) => wanted.has(m.id))
    // A reaction read here while its message wasn't is recorded and counted nowhere: it counts now.
    const uncounted = new Set(
        texts.filter((m) => !heldIds.has(m.id)).flatMap((m) => [...m.reactions, ...(m.reactionSnapshot?.since ?? [])].map((r) => r.id)),
    )
    const recorded = Object.fromEntries(Object.entries(held.appliedReactionIds).filter(([id]) => !uncounted.has(id)))
    const filled = withRestored({ ...held, appliedReactionIds: recorded }, texts, myAddress, toCached)

    // Those history alone holds stay out: the archive may hold the one that undid it, or not.
    const reactions = archivedReactions(entries.filter((entry) => wanted.has(entry.id) && heldIds.has(entry.id)))
    const reactionIds = new Set(reactions.map((r) => r.reaction_message_id))
    let messages = filled.messages.filter((m) => !(m.undecrypted && reactionIds.has(m.id)))
    let appliedReactionIds = filled.appliedReactionIds
    for (const reaction of reactions) {
        const folded = foldReaction(messages, appliedReactionIds, reaction, reaction.reactor_address === myAddress)
        if (!folded) continue
        messages = folded.messages ?? messages
        appliedReactionIds = folded.appliedReactionIds
    }
    return { ...filled, messages, appliedReactionIds }
}
