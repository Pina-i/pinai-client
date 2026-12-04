import type { GroupEvent } from "./group-event"
import { addressParts } from "./identity"

/** Attachment metadata as returned by the IdP REST API and on the WS new_dm event. */
export interface Attachment {
    id: string
    mime_type: string
    byte_size: number
    original_filename: string
}

/**
 * Raw API response: a single direct message.
 *
 * After Phase 3 the body on the wire is opaque MLS ciphertext, base64-encoded.
 * Reactions, reply previews, and edited content live inside the encrypted
 * stream — server only sees `reply_to_id` for thread routing. Plaintext is
 * reconstructed locally via `IE2eePort.decryptInbound` and cached under
 * `data.plaintextByMessageId` for re-render after MLS forward secrecy
 * deletes the per-message keys.
 */
export interface DirectMessage {
    id: string
    conversation_id: string
    sender_actor_uri: string
    sender_display_name: string | null
    /** Base64 of the TLS-encoded MLSMessage. Server never inspects. */
    mls_ciphertext: string
    activity_uri: string
    federation_status: "pending" | "delivered" | "failed"
    created_at: string
    edited_at: string | null
    /** Server-visible parent ID for thread routing. Preview lives in MLS body. */
    reply_to_id: string | null
    attachments?: Attachment[]
}

/** Member info in a conversation list entry. */
export interface ConversationMemberInfo {
    actorUri: string
    displayName: string | null
    avatarUrl: string | null
}

/**
 * Raw API response: one entry from GET /api/dm (conversation list).
 *
 * Phase 3 dropped `last_message_preview` — the body is opaque ciphertext
 * server-side; the client reconstructs a preview from its decrypted MLS
 * stream (Phase 5+).
 */
export interface DmConversationSummary {
    conversation_id: string
    kind: "dm" | "group"
    name: string | null
    members: ConversationMemberInfo[]
    last_message_sender: string | null
    unread_count: number
    last_message_at: string | null
    /**
     * When the caller was removed from this group; `null` while they are in it. A removed group
     * stays listed as it stood then, with its history up to the removal, until they clear it.
     */
    removed_at: string | null
}

/** A page of `GET /api/dm/{id}`, newest first: the messages, and a group's changes among them. */
export interface ConversationHistory {
    messages: DirectMessage[]
    events: GroupEvent[]
}


/** Anything placed on a conversation's timeline. */
export interface TimelineEntry {
    id: string
    /** ISO 8601 instant. */
    createdAt: string
}

/** How much of a message this device holds: a copy marked either way gives way to a fuller one. */
export interface Decryption {
    /** It couldn't decrypt it: a placeholder until a decrypted copy comes. */
    undecrypted?: true
    /**
     * It read only its last edit — history's row of a message it never held carries the edit's ciphertext —: the edit's
     * text, without its first text's attachment keys or reply preview, which the archive's copy brings.
     */
    editOnly?: true
}

/** What a timeline shows in place of a text this device never read. */
export const UNDECRYPTABLE_TEXT = "[encrypted]"

// A placeholder knows nothing of its message, its last edit alone part of it, any other copy all of it.
function knowledge(copy: Decryption): number {
    return copy.undecrypted ? 0 : copy.editOnly ? 1 : 2
}

/** What the merge reads of a copy's text, for the entries that have one. */
type TextCopy = Decryption & { content?: string; edited?: boolean }

// The held copy wins — it is the one already decrypted — unless the other knows more of the message: that one then
// takes over, with what only the held copy knew (reactions folded into it, a send status, its edit's time).
function keepCopy<T extends TextCopy>(held: T, other: T): T {
    if (knowledge(other) <= knowledge(held)) return held
    const known = { ...held }
    delete known.undecrypted
    delete known.editOnly
    const fuller = { ...known, ...other }
    // A first text no edit reached is older than the edit held: the edit stays on top of it.
    return held.editOnly && !other.edited ? { ...fuller, content: held.content, edited: true } : fuller
}

/**
 * Merge server history (oldest-first) into a conversation's cached timeline.
 * The cache is persisted, so history can hold entries newer than it, not only
 * older ones: sort instead of prepending. Sorting the whole list also repairs
 * a cache an earlier prepend left out of order. A cached entry wins over its
 * history copy, unless history's knows more of the message (`Decryption`).
 */
export function mergeMessageHistory<T extends TimelineEntry & TextCopy>(cached: T[], history: T[]): T[] {
    const fromHistory = new Map(history.map((m) => [m.id, m]))
    const cachedIds = new Set(cached.map((m) => m.id))
    const incoming = history.filter((m) => !cachedIds.has(m.id))
    const kept = cached.map((m) => {
        const copy = fromHistory.get(m.id)
        return copy ? keepCopy(m, copy) : m
    })
    // Stable sort: on a tie, history stays ahead of the cache.
    return [...incoming, ...kept].sort((a, b) => timeOf(a) - timeOf(b))
}

/**
 * A live entry into a cached timeline: appended when new; for one already held, the copy kept is
 * the held one unless the new one knows more of the message. The same list when nothing changes.
 */
export function addToTimeline<T extends { id: string } & TextCopy>(list: T[], entry: T): T[] {
    const at = list.findIndex((m) => m.id === entry.id)
    if (at === -1) return [...list, entry]
    const kept = keepCopy(list[at], entry)
    if (kept === list[at]) return list
    const next = [...list]
    next[at] = kept
    return next
}

export type TimelineItem<M, E> = { kind: "message"; entry: M } | { kind: "event"; entry: E }

/**
 * A conversation's messages and its group's changes as one timeline. The messages keep their
 * order; each change goes before the first message from after it, so before a message of the
 * same instant.
 */
export function interleaveTimeline<M extends TimelineEntry, E extends TimelineEntry>(
    messages: readonly M[],
    events: readonly E[],
): TimelineItem<M, E>[] {
    const items: TimelineItem<M, E>[] = []
    let next = 0
    for (const message of messages) {
        while (next < events.length && timeOf(events[next]) <= timeOf(message)) {
            items.push({ kind: "event", entry: events[next++] })
        }
        items.push({ kind: "message", entry: message })
    }
    for (; next < events.length; next++) items.push({ kind: "event", entry: events[next] })
    return items
}

/** Within this of the one before, a message of the same author continues its run under one name and avatar. */
export const SEQUENCE_GAP_MS = 5 * 60 * 1000

/**
 * Whether a message starts a run, showing its author and time: the first of the timeline or of a day (`previous`
 * null there, as after a group's change), another author's, or after {@link SEQUENCE_GAP_MS}.
 */
export function startsRun(
    previous: { authorAddress?: string; createdAt: string } | null,
    message: { authorAddress?: string; createdAt: string },
): boolean {
    if (!previous || previous.authorAddress == null || previous.authorAddress !== message.authorAddress) return true
    // A time that can't be read starts one: NaN is never within the gap.
    return !(Date.parse(message.createdAt) - Date.parse(previous.createdAt) <= SEQUENCE_GAP_MS)
}

/** Entries of a timeline in time order, those of one instant as they came. */
export function inTimeOrder<T extends TimelineEntry>(entries: readonly T[]): T[] {
    return [...entries].sort((a, b) => timeOf(a) - timeOf(b))
}

// An entry from before `createdAt` existed has no usable time; it is old by definition.
function timeOf(entry: TimelineEntry): number {
    const t = Date.parse(entry.createdAt)
    return Number.isNaN(t) ? -Infinity : t
}

/**
 * Where an own message stands. `failed`: the IdP never accepted it, so it is
 * sent again in place. `undelivered`: the IdP stored it but could not reach
 * the recipient's IdP; the row stays as the record of that attempt, and the
 * message is sent again as a new one.
 */
export type SendStatus = "sending" | "sent" | "failed" | "undelivered"

/** The send-lifecycle fields of an own message. */
export interface SendState {
    status?: SendStatus
    /** ISO instant of the last `status` change. */
    statusAt?: string
    /** An undelivered message that was already sent again as a new one. */
    resent?: boolean
    /** On the new message: the id of the undelivered one it was sent again from. */
    resentFrom?: string
    /** Why it failed, when that says more than the usual guess: no device of the recipient's could be reached. */
    failure?: "no-device"
}

/**
 * How long a send may stay `sending` before it counts as failed. A page closed
 * mid-send leaves the message `sending` in the persisted cache, where it would
 * never settle on its own, so it could never be retried.
 */
export const SEND_TIMEOUT_MS = 20_000

/**
 * Mark a send that has waited past {@link SEND_TIMEOUT_MS} as failed, so it
 * offers a retry. Returns the same object when nothing changes. An echo that
 * still arrives later reconciles the message to sent as usual.
 */
export function settleStaleSend<T extends SendState>(message: T, now: number): T {
    if (message.status !== "sending" || !message.statusAt) return message
    if (now - Date.parse(message.statusAt) < SEND_TIMEOUT_MS) return message
    return { ...message, status: "failed", statusAt: new Date(now).toISOString() }
}

/** An own message's echo: the IdP stored it, so a copy still `sending` or `failed` was sent. The same object otherwise. */
export function settleByEcho<T extends SendState>(message: T, at: string): T {
    if (message.status !== "sending" && message.status !== "failed") return message
    return { ...message, status: "sent", statusAt: at }
}

/**
 * The confirmed copy of an optimistic message replaces it, keeping what only
 * the client knows: which undelivered message it was sent again from.
 */
export function reconcileOptimistic<T extends SendState>(optimistic: T, confirmed: T): T {
    if (!optimistic.resentFrom || confirmed.resentFrom) return confirmed
    return { ...confirmed, resentFrom: optimistic.resentFrom }
}

/**
 * A sent message's confirmed copy into its timeline: in its optimistic copy's place (`clientId`), else
 * appended unless a copy under its id is held — the send's answer and its echo both bring it. The
 * same list when nothing changes.
 */
export function reconcileSent<T extends SendState & { id: string }>(list: T[], clientId: string, confirmed: T): T[] {
    const at = list.findIndex((m) => m.id === clientId)
    if (at !== -1) {
        const next = [...list]
        next[at] = reconcileOptimistic(list[at], confirmed)
        return next
    }
    if (list.some((m) => m.id === confirmed.id)) return list
    return [...list, confirmed]
}

/**
 * For each undelivered message that was sent again, the message that
 * replaced it — keyed by the undelivered message's id.
 */
export function resentCopies<T extends SendState & { id: string }>(messages: T[]): Map<string, T> {
    const copies = new Map<string, T>()
    for (const m of messages) if (m.resentFrom) copies.set(m.resentFrom, m)
    return copies
}

/**
 * Apply the IdP's delivery outcome to an own message. A failed delivery is
 * final — the IdP never retries it — so it overrides the status the client
 * recorded when the send returned. Returns the same object when nothing changes.
 */
export function applyFederationStatus<T extends SendState>(
    message: T,
    federationStatus: DirectMessage["federation_status"],
    at: string,
): T {
    if (federationStatus !== "failed" || message.status === "undelivered") return message
    return { ...message, status: "undelivered", statusAt: at }
}

/**
 * One wording for every undelivered 1:1 message, whatever stopped it: the sender must not tell a
 * block from a contact setting or from a server that didn't answer.
 */
export const UNDELIVERED_DM_HINT = "They may only accept messages from friends, or their server may be unreachable."

/** The line under an undelivered DM: what its failure tells, else the usual guess. */
export function undeliveredHint(message: Pick<SendState, "failure">): string {
    return message.failure === "no-device"
        ? "They haven't signed in on a device that can receive it yet. Try again once they have."
        : UNDELIVERED_DM_HINT
}

/** Whether an own message is still waiting to be sent again. */
export function awaitsResend(message: SendState): boolean {
    return message.status === "failed" || (message.status === "undelivered" && !message.resent)
}

/** A resend needs the plaintext, which a device that never held it (another device's echo) has only as the placeholder. */
export function canResend(message: { content: string }): boolean {
    return message.content !== UNDECRYPTABLE_TEXT
}

/** The fields a route needs to name a row of the conversation list. */
export interface ConversationRef {
    id: string
    kind: "dm" | "group"
    /** For a group, its first other member's address. */
    address: string
}

/**
 * The conversation a route param names: a conversation id, or a peer's
 * address — which designates the 1:1 with them, never a group. A group also
 * carries a member's address, so matching groups by address would open the
 * group instead of the private conversation.
 */
export function findConversation<T extends ConversationRef>(conversations: T[], ref: string): T | undefined {
    return conversations.find((c) => c.id === ref) ?? conversations.find((c) => c.kind === "dm" && c.address === ref)
}

/**
 * Whether a route ref the list doesn't hold opens a new private conversation: an address does,
 * an id never — a group id is not an address.
 */
export function startsConversation(ref: string): boolean {
    const { handle, host } = addressParts(ref)
    return handle !== "" && host !== ""
}
