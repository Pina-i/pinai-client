/**
 * Editing, once for every client: the user's own message only, its new text shown at once and marked edited, encrypted,
 * sent in place of the old and archived; a failure puts the message back as it was.
 */
import { afterEach, describe, expect, it, vi } from "vitest"

import { archivedEdit } from "@pinai/domain/models/history-archive"
import { editedSince } from "@pinai/domain/models/received-message"
import type { CachedTimelineMessage, ConversationTimeline, IConversationCache } from "@pinai/domain/ports/conversation-cache.port"
import type { IDmPort } from "@pinai/domain/ports/dm.port"
import { editMessageUseCase, type EditContext } from "@pinai/domain/usecases/dm/edit-message.usecase"

const ME = "alice@kauai.pinai"
const IDP = "https://kauai.pinai"
const AT = "2026-11-27T10:00:00.000Z"
const NOW = "2026-11-27T10:05:00.000Z"
const CIPHERTEXT = Uint8Array.from("ciphertext", (c) => c.charCodeAt(0))

type Row = CachedTimelineMessage

function message(overrides: Partial<Row> = {}): Row {
    return { id: "m1", author: "Alice", authorAddress: ME, content: "kia ora", createdAt: AT, ...overrides }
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
    const deps = {
        cache,
        e2ee: { encryptOutbound: vi.fn(async () => CIPHERTEXT), bufferEditForArchive: vi.fn() },
        dm: { editMessage: vi.fn(async (..._args: Parameters<IDmPort["editMessage"]>) => {}) },
        report: vi.fn(),
    }
    return { deps, held: () => timeline.messages[0] }
}

const CONTEXT: EditContext = { me: { address: ME }, session: { idpUrl: IDP, accessToken: "access-1" } }
const edit = (text: string) => ({ conversationId: "c1", messageId: "m1", text })

afterEach(() => vi.useRealTimers())

describe("editMessageUseCase", () => {
    it("shows the new text at once, marked edited, then encrypts the edit and sends it in place of the old", async () => {
        const { deps, held } = harness()
        deps.e2ee.encryptOutbound.mockImplementation(async () => {
            expect(held()).toMatchObject({ content: "kia ora koutou", edited: true })
            return CIPHERTEXT
        })

        expect(await editMessageUseCase(edit("  kia ora koutou "), CONTEXT, deps)).toBe("sent")

        expect(deps.e2ee.encryptOutbound).toHaveBeenCalledWith("c1", {
            version: 1,
            kind: "edit",
            body: { target_message_id: "m1", new_text: "kia ora koutou" },
        })
        expect(deps.dm.editMessage).toHaveBeenCalledWith(IDP, "access-1", "m1", btoa("ciphertext"))
        expect(held()).toMatchObject({ content: "kia ora koutou", edited: true })
    })

    it("forgets an earlier edit's time: the IdP's row then holds this device's own edit, which never decrypts here", async () => {
        const { deps, held } = harness([message({ content: "kia ora e hoa", edited: true, editedAt: AT })])

        await editMessageUseCase(edit("kia ora koutou"), CONTEXT, deps)

        expect(held()).toEqual(message({ content: "kia ora koutou", edited: true }))
        expect(editedSince(held(), NOW)).toBe(false)
    })

    it("archives the edit under its ciphertext, the message's author as its sender", async () => {
        vi.useFakeTimers({ now: new Date(NOW), toFake: ["Date"] })
        const { deps } = harness()

        await editMessageUseCase(edit("kia ora koutou"), CONTEXT, deps)

        expect(deps.e2ee.bufferEditForArchive).toHaveBeenCalledWith(
            "c1",
            CIPHERTEXT,
            archivedEdit({ address: ME, displayName: "Alice" }, NOW, { target_message_id: "m1", new_text: "kia ora koutou" }),
        )
    })

    it("never edits someone else's message, even under the user's display name", async () => {
        const { deps, held } = harness([message({ authorAddress: "alice@moana.social" })])

        expect(await editMessageUseCase(edit("kia ora koutou"), CONTEXT, deps)).toBe("unchanged")

        expect(deps.e2ee.encryptOutbound).not.toHaveBeenCalled()
        expect(held().content).toBe("kia ora")
    })

    it.each<[string, Partial<Row>]>([
        ["still sending", { status: "sending" }],
        ["failed", { status: "failed" }],
        ["undelivered", { status: "undelivered" }],
        ["undecrypted", { undecrypted: true }],
    ])("never edits a message %s", async (_, state) => {
        const { deps, held } = harness([message(state)])

        expect(await editMessageUseCase(edit("kia ora koutou"), CONTEXT, deps)).toBe("unchanged")

        expect(deps.e2ee.encryptOutbound).not.toHaveBeenCalled()
        expect(held().content).toBe("kia ora")
    })

    it("sends nothing for an emptied text, and leaves the message as it was", async () => {
        const { deps, held } = harness()

        expect(await editMessageUseCase(edit("   "), CONTEXT, deps)).toBe("unchanged")

        expect(deps.e2ee.encryptOutbound).not.toHaveBeenCalled()
        expect(held()).toEqual(message())
    })

    it("sends nothing for a text left as it was", async () => {
        const { deps, held } = harness()

        expect(await editMessageUseCase(edit(" kia ora "), CONTEXT, deps)).toBe("unchanged")

        expect(deps.e2ee.encryptOutbound).not.toHaveBeenCalled()
        expect(held()).toEqual(message())
    })

    it("changes nothing and sends nothing without a session, and answers that it failed", async () => {
        const { deps, held } = harness()

        expect(await editMessageUseCase(edit("kia ora koutou"), { ...CONTEXT, session: null }, deps)).toBe("failed")

        expect(deps.e2ee.encryptOutbound).not.toHaveBeenCalled()
        expect(held()).toEqual(message())
    })

    it("puts the text back when the send fails, and answers so", async () => {
        const { deps, held } = harness()
        deps.dm.editMessage.mockRejectedValue(new Error("500"))

        expect(await editMessageUseCase(edit("kia ora koutou"), CONTEXT, deps)).toBe("failed")

        expect(held().content).toBe("kia ora")
        expect(deps.e2ee.bufferEditForArchive).not.toHaveBeenCalled()
        expect(deps.report).toHaveBeenCalled()
    })

    it("leaves a message never edited before unmarked when its edit fails", async () => {
        const { deps, held } = harness()
        deps.e2ee.encryptOutbound.mockRejectedValue(new Error("no group"))

        await editMessageUseCase(edit("kia ora koutou"), CONTEXT, deps)

        expect(held()).toEqual(message())
    })

    it("puts an edited message back as it was, its edit's time with it, when a further edit fails", async () => {
        const before = message({ content: "kia ora e hoa", edited: true, editedAt: AT })
        const { deps, held } = harness([before])
        deps.dm.editMessage.mockRejectedValue(new Error("500"))

        await editMessageUseCase(edit("kia ora koutou"), CONTEXT, deps)

        expect(held()).toEqual(before)
    })
})
