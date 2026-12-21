/**
 * Reacting, once for every client: the user's reaction shown at once, added or taken back by what they hold, encrypted
 * and sent by the conversation's own route, archived under the IdP's row; a failure takes it back.
 */
import { describe, expect, it, vi } from "vitest"

import type { DirectMessage } from "@pinai/domain/models/dm"
import { archivedReaction } from "@pinai/domain/models/history-archive"
import type { CachedTimelineMessage, ConversationTimeline, IConversationCache } from "@pinai/domain/ports/conversation-cache.port"
import type { IDmPort } from "@pinai/domain/ports/dm.port"
import type { IGroupPort } from "@pinai/domain/ports/group.port"
import { reactUseCase, type ReactContext } from "@pinai/domain/usecases/dm/react.usecase"
import { receiveMessageUseCase } from "@pinai/domain/usecases/dm/receive-message.usecase"

const ME = "alice@kauai.pinai"
const ME_URI = "https://kauai.pinai/users/alice"
const BOB = "bob@moana.social"
const IDP = "https://kauai.pinai"
const AT = "2026-11-27T10:00:00.000Z"
const STORED_AT = "2026-11-27T10:00:01.000Z"
const CIPHERTEXT = Uint8Array.from("ciphertext", (c) => c.charCodeAt(0))

type Row = CachedTimelineMessage

function message(overrides: Partial<Row> = {}): Row {
    return { id: "m1", author: "Bob", authorAddress: BOB, content: "kia ora", createdAt: AT, ...overrides }
}

function stored(overrides: Partial<DirectMessage> = {}): DirectMessage {
    return {
        id: "server-r1",
        conversation_id: "c1",
        sender_actor_uri: "https://kauai.pinai/users/alice",
        sender_display_name: "Alice",
        mls_ciphertext: "",
        activity_uri: "",
        federation_status: "pending",
        created_at: STORED_AT,
        edited_at: null,
        reply_to_id: null,
        ...overrides,
    }
}

function harness(held: Row[] = [message()]) {
    let timeline: ConversationTimeline<Row> = { messages: held, appliedReactionIds: {}, groupEvents: [], newDeviceLines: [] }
    const cache: IConversationCache<Row> = {
        read: async () => timeline,
        update: async (_id, change) => {
            timeline = change(timeline)
        },
        conversationIds: async () => ["c1"],
        toCached: (m) => m,
    }
    let next = 0
    const deps = {
        cache,
        e2ee: { encryptOutbound: vi.fn(async () => CIPHERTEXT), bufferForArchive: vi.fn() },
        dm: { sendMessage: vi.fn(async (..._args: Parameters<IDmPort["sendMessage"]>) => stored()) },
        group: { sendGroupMessage: vi.fn(async (..._args: Parameters<IGroupPort["sendGroupMessage"]>) => stored()) },
        newId: () => `local-${++next}`,
        report: vi.fn(),
    }
    return { deps, timeline: () => timeline, reactions: () => timeline.messages[0].reactions ?? [] }
}

const DM: ReactContext = {
    me: { address: ME, name: "Alice" },
    route: { kind: "dm", recipientAddress: BOB },
    session: { idpUrl: IDP, accessToken: "access-1" },
}
const GROUP: ReactContext = { ...DM, route: { kind: "group" } }
const THUMBS = { conversationId: "c1", messageId: "m1", emoji: "👍" }

describe("reactUseCase", () => {
    it("shows the user's reaction before anything is encrypted", async () => {
        const { deps, reactions } = harness()
        deps.e2ee.encryptOutbound.mockImplementation(async () => {
            expect(reactions()).toEqual([{ emoji: "👍", count: 1, reacted: true }])
            return CIPHERTEXT
        })

        expect(await reactUseCase(THUMBS, DM, deps)).toBe("sent")

        expect(deps.e2ee.encryptOutbound).toHaveBeenCalledWith("c1", {
            version: 1,
            kind: "reaction",
            body: { target_message_id: "m1", emoji: "👍", op: "add" },
        })
        expect(reactions()).toEqual([{ emoji: "👍", count: 1, reacted: true }])
    })

    it("sends a group reaction to the group, never to a member's 1:1", async () => {
        const { deps } = harness()

        await reactUseCase(THUMBS, GROUP, deps)

        expect(deps.group.sendGroupMessage).toHaveBeenCalledWith(IDP, "access-1", "c1", btoa("ciphertext"))
        expect(deps.dm.sendMessage).not.toHaveBeenCalled()
    })

    it("sends a 1:1 reaction to the peer", async () => {
        const { deps } = harness()

        await reactUseCase(THUMBS, DM, deps)

        expect(deps.dm.sendMessage).toHaveBeenCalledWith(IDP, "access-1", BOB, btoa("ciphertext"))
        expect(deps.group.sendGroupMessage).not.toHaveBeenCalled()
    })

    it("takes back a reaction the user made already", async () => {
        const { deps, reactions } = harness([message({ reactions: [{ emoji: "👍", count: 2, reacted: true }] })])

        await reactUseCase(THUMBS, DM, deps)

        expect(deps.e2ee.encryptOutbound).toHaveBeenCalledWith("c1", expect.objectContaining({ body: expect.objectContaining({ op: "remove" }) }))
        expect(reactions()).toEqual([{ emoji: "👍", count: 1, reacted: false }])
    })

    it("archives the reaction under the row the IdP stored", async () => {
        const { deps } = harness()

        await reactUseCase(THUMBS, GROUP, deps)

        expect(deps.e2ee.bufferForArchive).toHaveBeenCalledWith(
            "c1",
            "server-r1",
            archivedReaction({ address: ME, displayName: "Alice" }, STORED_AT, { target_message_id: "m1", emoji: "👍", op: "add" }),
        )
    })

    it("takes the reaction back when the send fails", async () => {
        const { deps, reactions } = harness()
        deps.group.sendGroupMessage.mockRejectedValue(new Error("403"))

        expect(await reactUseCase(THUMBS, GROUP, deps)).toBe("failed")

        expect(reactions()).toEqual([])
        expect(deps.e2ee.bufferForArchive).not.toHaveBeenCalled()
        expect(deps.report).toHaveBeenCalled()
    })

    it("puts a taken-back reaction back when its removal fails", async () => {
        const { deps, reactions } = harness([message({ reactions: [{ emoji: "👍", count: 1, reacted: true }] })])
        deps.e2ee.encryptOutbound.mockRejectedValue(new Error("no group"))

        expect(await reactUseCase(THUMBS, DM, deps)).toBe("failed")

        expect(reactions()).toEqual([{ emoji: "👍", count: 1, reacted: true }])
    })

    it("encrypts nothing and shows nothing while a DM's other member is unknown", async () => {
        const { deps, reactions } = harness()

        expect(await reactUseCase(THUMBS, { ...DM, route: null }, deps)).toBe("unsent")

        expect(deps.e2ee.encryptOutbound).not.toHaveBeenCalled()
        expect(reactions()).toEqual([])
    })

    it("encrypts nothing and shows nothing without a session", async () => {
        const { deps, reactions } = harness()

        expect(await reactUseCase(THUMBS, { ...DM, session: null }, deps)).toBe("unsent")

        expect(deps.e2ee.encryptOutbound).not.toHaveBeenCalled()
        expect(reactions()).toEqual([])
    })

    it("does nothing for a message the conversation doesn't hold", async () => {
        const { deps, timeline } = harness([])

        expect(await reactUseCase(THUMBS, DM, deps)).toBe("unsent")

        expect(deps.e2ee.encryptOutbound).not.toHaveBeenCalled()
        expect(timeline().appliedReactionIds).toEqual({})
    })

    it.each<[string, Partial<Row>]>([
        ["still sending", { status: "sending" }],
        ["failed", { status: "failed" }],
        ["undelivered", { status: "undelivered" }],
        ["undecrypted", { undecrypted: true }],
    ])("encrypts nothing and shows nothing on a message %s", async (_, state) => {
        const { deps, reactions } = harness([message(state)])

        expect(await reactUseCase(THUMBS, DM, deps)).toBe("unsent")

        expect(deps.e2ee.encryptOutbound).not.toHaveBeenCalled()
        expect(reactions()).toEqual([])
    })

    describe("its echo", () => {
        const echo = {
            message_id: "server-r1",
            conversation_id: "c1",
            kind: "group" as const,
            sender_address: ME_URI,
            sender_display_name: "Alice",
            mls_ciphertext: btoa("ciphertext"),
            created_at: STORED_AT,
        }
        const receiving = () => ({ decryptInbound: vi.fn(async () => null), bufferForArchive: vi.fn(), bufferEditForArchive: vi.fn() })

        it("takes the IdP's echo of the user's reaction for this device's own, never decrypting it", async () => {
            const { deps } = harness()
            await reactUseCase(THUMBS, GROUP, deps)
            const e2ee = receiving()

            expect(await receiveMessageUseCase(echo, { myAddress: ME }, { e2ee, cache: deps.cache })).toEqual({ kind: "echo" })

            expect(e2ee.decryptInbound).not.toHaveBeenCalled()
        })

        it("knows an echo that beats the send's answer", async () => {
            const { deps } = harness()
            let answer: (row: DirectMessage) => void = () => {}
            deps.group.sendGroupMessage.mockImplementation(() => new Promise((resolve) => (answer = resolve)))
            const reacting = reactUseCase(THUMBS, GROUP, deps)
            await vi.waitFor(() => expect(deps.group.sendGroupMessage).toHaveBeenCalled())
            const e2ee = receiving()

            const arrival = receiveMessageUseCase(echo, { myAddress: ME }, { e2ee, cache: deps.cache })
            answer(stored())
            await reacting

            expect(await arrival).toEqual({ kind: "echo" })
            expect(e2ee.decryptInbound).not.toHaveBeenCalled()
        })
    })
})
