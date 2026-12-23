/**
 * A conversation's messages this device can't read, read from the account's archive, where another of the user's
 * devices put them: which are looked for, when again, what goes into the timeline, and how far the archive is read.
 */
import { describe, expect, it, vi } from "vitest"

import { UNDECRYPTABLE_TEXT } from "@pinai/domain/models/dm"
import type { ApplicationMessage } from "@pinai/domain/models/e2ee"
import { ARCHIVE_CLOCK_SLACK_MS, archiveLookDelay, type ArchivedEntry } from "@pinai/domain/models/history-archive"
import type { CachedTimelineMessage, ConversationTimeline, IConversationCache } from "@pinai/domain/ports/conversation-cache.port"
import { fillFromArchiveUseCase } from "@pinai/domain/usecases/dm/fill-from-archive.usecase"
import type { UnreadRow } from "@pinai/domain/usecases/dm/load-conversation.usecase"

const ME = "alice@kauai.pinai"
const BOB = "bob@moana.social"
const CONVERSATION = "1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d"
const SESSION = { idpUrl: "https://kauai.pinai", accessToken: "access-1" }
const at = (minute: number) => new Date(Date.UTC(2026, 11, 23, 14, minute)).toISOString()

type Row = CachedTimelineMessage

const readable = (id: string, minute: number, content: string, more: Partial<Row> = {}): Row => ({
    id,
    author: "Bob",
    authorAddress: BOB,
    content,
    createdAt: at(minute),
    ...more,
})
const unreadable = (id: string, minute: number) => readable(id, minute, UNDECRYPTABLE_TEXT, { undecrypted: true })

function archived(id: string, minute: number, app: Omit<ApplicationMessage, "version">, sender = BOB): ArchivedEntry {
    return {
        conversationId: CONVERSATION,
        id,
        archivedAt: at(minute),
        envelope: { v: 1, sender_address: sender, sender_display_name: "Bob", created_at: at(minute), app: { version: 1, ...app } } as ArchivedEntry["envelope"],
    }
}
const text = (id: string, minute: number, words: string) => archived(id, minute, { kind: "text", body: { text: words } })
const reaction = (id: string, minute: number, target: string, sender = BOB) =>
    archived(id, minute, { kind: "reaction", body: { target_message_id: target, emoji: "🌊", op: "add" } }, sender)

function conversation(messages: Row[], entries: ArchivedEntry[] | null = [], appliedReactionIds: Record<string, true> = {}) {
    let timeline: ConversationTimeline<Row> = { messages, appliedReactionIds, groupEvents: [], newDeviceLines: [] }
    const cache: IConversationCache<Row> = {
        read: async () => timeline,
        update: async (_id, change) => {
            timeline = change(timeline)
        },
        conversationIds: async () => [CONVERSATION],
        toCached: (m) => m,
    }
    let clock = Date.parse(at(30))
    const e2ee = { archivedSince: vi.fn(async (..._args: unknown[]): Promise<ArchivedEntry[] | null> => entries) }
    return {
        e2ee,
        timeline: () => timeline,
        later: (ms: number) => void (clock += ms),
        open: (unread: UnreadRow[] = []) => fillFromArchiveUseCase(SESSION, CONVERSATION, ME, unread, { e2ee, cache, now: () => clock }),
    }
}

describe("fillFromArchiveUseCase", () => {
    it("reads what this device couldn't, where it stood, with its later edit", async () => {
        const { e2ee, open, timeline } = conversation(
            [readable("m1", 1, "before"), unreadable("m2", 2), unreadable("m3", 3), readable("m4", 4, "after")],
            [archived("e1", 6, { kind: "edit", body: { target_message_id: "m3", new_text: "two, corrected" } }), text("m3", 3, "two"), text("m2", 2, "one")],
        )

        await open()

        expect(timeline().messages.map((m) => [m.content, m.undecrypted ?? false])).toEqual([
            ["before", false],
            ["one", false],
            ["two, corrected", false],
            ["after", false],
        ])
        expect(e2ee.archivedSince).toHaveBeenCalledExactlyOnceWith(SESSION.idpUrl, SESSION.accessToken, CONVERSATION, Date.parse(at(2)) - ARCHIVE_CLOCK_SLACK_MS)
    })

    it("asks for nothing when every message is read", async () => {
        const { e2ee, open } = conversation([readable("m1", 1, "kia ora")])
        await open()
        expect(e2ee.archivedSince).not.toHaveBeenCalled()
    })

    it("fills only those: a message held stays as it is, one it doesn't hold isn't added", async () => {
        const { open, timeline } = conversation(
            [readable("m1", 1, "as edited here"), unreadable("m2", 2)],
            [text("m1", 1, "as archived"), text("m2", 2, "one"), text("m9", 5, "of an older page")],
        )
        await open()
        expect(timeline().messages.map((m) => m.content)).toEqual(["as edited here", "one"])
    })

    it("brings back the rows history held and this device couldn't read, with a reaction it read before them", async () => {
        const { open, timeline } = conversation(
            [readable("m2", 5, "after", { reactions: [{ emoji: "🌊", count: 2, reacted: false }] })],
            [archived("r9", 7, { kind: "reaction", body: { target_message_id: "m2", emoji: "🌊", op: "remove" } }), reaction("r1", 6, "m1"), text("m1", 1, "before it was in")],
            { r1: true },
        )
        await open([
            { id: "m1", createdAt: at(1) },
            { id: "m2", createdAt: at(5) },
            { id: "r9", createdAt: at(7) },
        ])
        expect(timeline().messages.map((m) => [m.content, m.reactions])).toEqual([
            ["before it was in", [{ emoji: "🌊", count: 1, reacted: false }]],
            // A reaction only history holds stays out, as before.
            ["after", [{ emoji: "🌊", count: 2, reacted: false }]],
        ])
        expect(timeline().appliedReactionIds).toEqual({ r1: true })
    })

    it("puts an unreadable reaction on its message, once, its placeholder gone", async () => {
        const { open, timeline } = conversation(
            [readable("m1", 1, "kia ora"), unreadable("m2", 2), unreadable("r1", 3), unreadable("r2", 4)],
            [reaction("r2", 4, "m2"), reaction("r1", 3, "m1", ME), text("m2", 2, "one")],
        )
        await open()
        expect(timeline().messages.map((m) => [m.id, m.reactions])).toEqual([
            ["m1", [{ emoji: "🌊", count: 1, reacted: true }]],
            ["m2", [{ emoji: "🌊", count: 1, reacted: false }]],
        ])
        expect(timeline().appliedReactionIds).toEqual({ r1: true, r2: true })
    })

    it("looks for one the archive hasn't again later and later, a new one at once", async () => {
        const { e2ee, open, later, timeline } = conversation([unreadable("m1", 1)])
        await open()
        await open()
        expect(e2ee.archivedSince).toHaveBeenCalledTimes(1)

        later(30_000)
        await open()
        later(30_000)
        await open()
        expect(e2ee.archivedSince).toHaveBeenCalledTimes(2)

        timeline().messages.push(unreadable("m2", 20))
        await open()
        expect(e2ee.archivedSince).toHaveBeenLastCalledWith(SESSION.idpUrl, SESSION.accessToken, CONVERSATION, Date.parse(at(20)) - ARCHIVE_CLOCK_SLACK_MS)
        expect([1, 2, 3, 8, 40].map(archiveLookDelay)).toEqual([30_000, 60_000, 120_000, 3_600_000, 3_600_000])
    })

    it("counts no look that failed, nor one without the words", async () => {
        const { e2ee, open, timeline } = conversation([unreadable("m1", 1)], [text("m1", 1, "one")])
        e2ee.archivedSince.mockRejectedValueOnce(new TypeError("Failed to fetch")).mockResolvedValueOnce(null)

        await expect(open()).rejects.toThrow("Failed to fetch")
        await open()
        expect(timeline().messages[0].undecrypted).toBe(true)
        await open()
        expect(timeline().messages[0].content).toBe("one")
    })
})
