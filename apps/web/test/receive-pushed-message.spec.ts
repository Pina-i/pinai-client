/**
 * A message pushed to a phone, received as the socket's are (`identity-provider/specs/push.md § 6`): opened, read
 * through the one-message route when it came as its ids, decrypted once whichever path brings it first — the socket, the
 * push, history, or two at once —, and what its notice says and whether it shows.
 */
import { describe, expect, it, vi } from "vitest"

import { UNDECRYPTABLE_TEXT, type DirectMessage } from "@pinai/domain/models/dm"
import type { ApplicationMessage, AttachmentBlobKey } from "@pinai/domain/models/e2ee"
import { messageNotice, noticePreview, showsMessageNotice } from "@pinai/domain/models/message-notice"
import type { PushedMessage } from "@pinai/domain/models/pushed-message"
import type { NotificationSettings } from "@pinai/domain/models/user-settings"
import type { DmEventPayload } from "@pinai/domain/models/ws"
import type { CachedTimelineMessage, ConversationTimeline, IConversationCache } from "@pinai/domain/ports/conversation-cache.port"
import type { IDmPort } from "@pinai/domain/ports/dm.port"
import { inConversationTurn } from "@pinai/domain/usecases/dm/conversation-turn.usecase"
import { loadConversationUseCase } from "@pinai/domain/usecases/dm/load-conversation.usecase"
import { receiveMessageUseCase } from "@pinai/domain/usecases/dm/receive-message.usecase"
import { receivePushedMessageUseCase } from "@pinai/domain/usecases/dm/receive-pushed-message.usecase"

const ME = "alice@kauai.pinai"
const ME_URI = "https://kauai.pinai/users/alice"
const BOB = "bob@moana.social"
const BOB_URI = "https://moana.social/users/bob"
const AT = "2026-12-04T10:00:00.000Z"
const CONVERSATION = "1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d"
const MESSAGE = "6f1c2b7a-3d4e-4f50-8a61-72b3c4d5e6f7"
const SESSION = { idpUrl: "https://kauai.pinai", accessToken: "access-1" }
const PHOTO = { id: "a1", mime_type: "application/octet-stream", byte_size: 9, original_filename: "encrypted" }
const keyOf = (id: string, mime_type: string, original_filename = "IMG.webp") =>
    ({ id, key: new Uint8Array(32), nonce: new Uint8Array(12), mime_type, original_filename, byte_size: 9 }) as AttachmentBlobKey

type Row = CachedTimelineMessage

function live(overrides: Partial<DmEventPayload> = {}): DmEventPayload {
    return {
        message_id: MESSAGE,
        conversation_id: CONVERSATION,
        kind: "dm",
        sender_address: BOB_URI,
        sender_display_name: "Bob",
        mls_ciphertext: btoa("ciphertext"),
        created_at: AT,
        reply_to_id: null,
        attachments: [],
        ...overrides,
    }
}

function historyRow(overrides: Partial<DirectMessage> = {}): DirectMessage {
    return {
        id: MESSAGE,
        conversation_id: CONVERSATION,
        sender_actor_uri: BOB_URI,
        sender_display_name: "Bob",
        mls_ciphertext: btoa("ciphertext"),
        activity_uri: "",
        federation_status: "delivered",
        created_at: AT,
        edited_at: null,
        reply_to_id: null,
        ...overrides,
    }
}

const text = (body: unknown): ApplicationMessage => ({ version: 1, kind: "text", body })
const reaction = (body: unknown): ApplicationMessage => ({ version: 1, kind: "reaction", body })

function memoryCache(held: Partial<ConversationTimeline<Row>> = {}) {
    let timeline: ConversationTimeline<Row> = { messages: [], appliedReactionIds: {}, groupEvents: [], newDeviceLines: [], ...held }
    const cache: IConversationCache<Row> = {
        read: async () => timeline,
        update: async (_id, change) => {
            timeline = change(timeline)
        },
        conversationIds: async () => [CONVERSATION],
        toCached: (m) => m,
    }
    return { cache, timeline: () => timeline }
}

/** MLS as it is: a ciphertext decrypts once, its keys gone after; each decrypt takes a while. */
function e2ee(app: ApplicationMessage | null, opened: PushedMessage | null = { kind: "message", message: live(), senderActorUri: BOB_URI, groupName: null }) {
    let consumed = false
    return {
        openPushedMessage: vi.fn(async (_sealed: string) => opened),
        decryptInbound: vi.fn(async () => {
            await new Promise((resolve) => setTimeout(resolve, 5))
            if (consumed) throw new Error("secret deleted")
            consumed = true
            return app
        }),
        bufferForArchive: vi.fn(),
        bufferEditForArchive: vi.fn(),
    }
}

function dm(row: DirectMessage | Error = historyRow()) {
    return {
        readMessage: vi.fn(async () => {
            if (row instanceof Error) throw row
            return row
        }),
    }
}

const context = { myAddress: ME, session: SESSION }

describe("receivePushedMessageUseCase", () => {
    it("decrypts the message it carries into the cache and tells its notice", async () => {
        const { cache, timeline } = memoryCache()
        const port = e2ee(text({ text: "on se voit demain ?" }))

        const notice = await receivePushedMessageUseCase("sealed", context, { e2ee: port, cache, dm: dm() })

        expect(port.openPushedMessage).toHaveBeenCalledWith("sealed")
        expect(port.decryptInbound).toHaveBeenCalledWith(CONVERSATION, expect.any(Uint8Array), SESSION)
        expect(timeline().messages).toMatchObject([{ id: MESSAGE, author: "Bob", content: "on se voit demain ?" }])
        expect(port.bufferForArchive).toHaveBeenCalledTimes(1)
        expect(notice).toEqual({ show: true, conversationId: CONVERSATION, senderName: "Bob", preview: "on se voit demain ?" })
    })

    it("names a group by the name it carries, else by the one the phone holds", async () => {
        const named = e2ee(text({ text: "hi" }), { kind: "message", message: live({ kind: "group" }), senderActorUri: BOB_URI, groupName: "Hikers" })
        const unnamed = e2ee(text({ text: "hi" }), { kind: "message", message: live({ kind: "group" }), senderActorUri: BOB_URI, groupName: null })
        const groupNameOf = vi.fn(() => "Whānau")

        expect(await receivePushedMessageUseCase("s", { ...context, groupNameOf }, { e2ee: named, cache: memoryCache().cache, dm: dm() })).toMatchObject({
            groupName: "Hikers",
        })
        expect(await receivePushedMessageUseCase("s", { ...context, groupNameOf }, { e2ee: unnamed, cache: memoryCache().cache, dm: dm() })).toMatchObject({
            groupName: "Whānau",
        })
        expect(groupNameOf).toHaveBeenCalledWith(CONVERSATION)
    })

    it("reads a message pushed as its ids, leaving the read marker, and receives it the same", async () => {
        const { cache, timeline } = memoryCache()
        const port = e2ee(text({ text: "long" }), { kind: "message-ref", conversationId: CONVERSATION, messageId: MESSAGE })
        const route = dm(historyRow({ attachments: [PHOTO] }))

        const notice = await receivePushedMessageUseCase("sealed", { ...context, groupNameOf: () => null }, { e2ee: port, cache, dm: route })

        expect(route.readMessage).toHaveBeenCalledWith(SESSION.idpUrl, SESSION.accessToken, CONVERSATION, MESSAGE)
        expect(timeline().messages).toMatchObject([{ id: MESSAGE, author: "Bob", authorAddress: BOB, content: "long", attachments: [PHOTO] }])
        expect(notice).toEqual({ show: true, conversationId: CONVERSATION, senderName: "Bob", preview: "long" })
    })

    it("shows nothing for ids it can't read: no session, the route refusing, another message answered", async () => {
        const ref: PushedMessage = { kind: "message-ref", conversationId: CONVERSATION, messageId: MESSAGE }
        const cases = [
            { context: { ...context, session: null }, route: dm() },
            { context, route: dm(new Error("404")) },
            { context, route: dm(historyRow({ id: "7a8b9c0d-1e2f-4a3b-8c4d-5e6f7a8b9c0d" })) },
        ]
        for (const { context, route } of cases) {
            const port = e2ee(text({ text: "x" }), ref)

            expect(await receivePushedMessageUseCase("s", context, { e2ee: port, cache: memoryCache().cache, dm: route })).toEqual({ show: false })
            expect(port.decryptInbound).not.toHaveBeenCalled()
        }
    })

    it("still decrypts without a session, catching nothing up", async () => {
        const port = e2ee(text({ text: "offline" }))

        const notice = await receivePushedMessageUseCase("s", { ...context, session: null }, { e2ee: port, cache: memoryCache().cache, dm: dm() })

        expect(port.decryptInbound).toHaveBeenCalledWith(CONVERSATION, expect.any(Uint8Array), undefined)
        expect(notice).toMatchObject({ show: true, preview: "offline" })
    })

    it("says a message it couldn't decrypt is new, keeping its placeholder", async () => {
        const { cache, timeline } = memoryCache()

        const notice = await receivePushedMessageUseCase("s", context, { e2ee: e2ee(null), cache, dm: dm() })

        expect(timeline().messages).toMatchObject([{ id: MESSAGE, content: UNDECRYPTABLE_TEXT, undecrypted: true }])
        expect(notice).toEqual({ show: true, conversationId: CONVERSATION, senderName: "Bob", preview: null })
    })

    it("shows nothing for a seal that doesn't open, a reaction, or the account's own message", async () => {
        const reacted = e2ee(reaction({ target_message_id: "m0", emoji: "🌺", op: "add" }))
        const own = e2ee(text({ text: "mine" }), { kind: "message", message: live({ sender_address: ME_URI }), senderActorUri: ME_URI, groupName: null })
        const sealedShut = e2ee(text({ text: "x" }), null)

        for (const port of [reacted, own, sealedShut]) {
            expect(await receivePushedMessageUseCase("s", context, { e2ee: port, cache: memoryCache().cache, dm: dm() })).toEqual({ show: false })
        }
        expect(sealedShut.decryptInbound).not.toHaveBeenCalled()
    })
})

describe("a message decrypted once, whichever path brings it", () => {
    it("push then socket: the socket finds it held and still answers who sent it", async () => {
        const { cache, timeline } = memoryCache()
        const port = e2ee(text({ text: "kia ora" }))

        await receivePushedMessageUseCase("s", context, { e2ee: port, cache, dm: dm() })
        const arrival = await receiveMessageUseCase(live(), { myAddress: ME, catchUp: SESSION }, { e2ee: port, cache })

        expect(port.decryptInbound).toHaveBeenCalledTimes(1)
        expect(arrival).toEqual({ kind: "message", senderAddress: BOB, mine: false })
        expect(timeline().messages).toMatchObject([{ content: "kia ora" }])
        expect(timeline().messages[0].undecrypted).toBeUndefined()
    })

    it("socket then push: the push tells the notice from what the socket stored", async () => {
        const { cache } = memoryCache()
        const port = e2ee(text({ text: "kia ora" }))

        await receiveMessageUseCase(live(), { myAddress: ME, catchUp: SESSION }, { e2ee: port, cache })
        const notice = await receivePushedMessageUseCase("s", context, { e2ee: port, cache, dm: dm() })

        expect(port.decryptInbound).toHaveBeenCalledTimes(1)
        expect(notice).toMatchObject({ show: true, preview: "kia ora" })
    })

    it("both at once: one after the other, the second finding it held", async () => {
        const { cache, timeline } = memoryCache()
        const port = e2ee(text({ text: "kia ora" }))

        const [notice, arrival] = await Promise.all([
            receivePushedMessageUseCase("s", context, { e2ee: port, cache, dm: dm() }),
            receiveMessageUseCase(live(), { myAddress: ME, catchUp: SESSION }, { e2ee: port, cache }),
        ])

        expect(port.decryptInbound).toHaveBeenCalledTimes(1)
        expect(notice).toMatchObject({ show: true, preview: "kia ora" })
        expect(arrival).toEqual({ kind: "message", senderAddress: BOB, mine: false })
        expect(timeline().messages).toMatchObject([{ content: "kia ora" }])
    })

    it("a reaction held is never decrypted again", async () => {
        const { cache } = memoryCache({ appliedReactionIds: { [MESSAGE]: true } })
        const port = e2ee(reaction({ target_message_id: "m0", emoji: "🌺", op: "add" }))

        expect(await receiveMessageUseCase(live(), { myAddress: ME }, { e2ee: port, cache })).toEqual({ kind: "reaction" })
        expect(port.decryptInbound).not.toHaveBeenCalled()
    })

    it("a placeholder held is tried again", async () => {
        const { cache, timeline } = memoryCache({
            messages: [{ id: MESSAGE, author: "Bob", authorAddress: BOB, content: UNDECRYPTABLE_TEXT, createdAt: AT, undecrypted: true }],
        })
        const port = e2ee(text({ text: "now" }))

        await receiveMessageUseCase(live(), { myAddress: ME }, { e2ee: port, cache })

        expect(port.decryptInbound).toHaveBeenCalledTimes(1)
        expect(timeline().messages).toMatchObject([{ content: "now" }])
        expect(timeline().messages[0].undecrypted).toBeUndefined()
    })

    it("history after reuses the copy the push stored", async () => {
        const { cache, timeline } = memoryCache()
        const port = e2ee(text({ text: "kia ora" }))
        const history = { getConversation: vi.fn(async () => ({ messages: [historyRow()], events: [] })) } as unknown as IDmPort

        await receivePushedMessageUseCase("s", context, { e2ee: port, cache, dm: dm() })
        await loadConversationUseCase(SESSION, CONVERSATION, { address: ME, display_name: "Alice", preferred_username: "alice" }, {
            e2ee: port,
            cache,
            port: history,
            refreshList: () => undefined,
        })

        expect(port.decryptInbound).toHaveBeenCalledTimes(1)
        expect(timeline().messages).toMatchObject([{ content: "kia ora" }])
    })

    it("history and a push at once: the second in the conversation's turn finds it held", async () => {
        const { cache, timeline } = memoryCache()
        const port = e2ee(text({ text: "kia ora" }))
        const history = { getConversation: vi.fn(async () => ({ messages: [historyRow()], events: [] })) } as unknown as IDmPort

        await Promise.all([
            loadConversationUseCase(SESSION, CONVERSATION, { address: ME, display_name: "Alice", preferred_username: "alice" }, {
                e2ee: port,
                cache,
                port: history,
                refreshList: () => undefined,
            }),
            receivePushedMessageUseCase("s", context, { e2ee: port, cache, dm: dm() }),
        ])

        expect(port.decryptInbound).toHaveBeenCalledTimes(1)
        expect(timeline().messages).toMatchObject([{ content: "kia ora" }])
    })
})

describe("inConversationTurn", () => {
    it("runs one conversation's turns one after the other, other conversations and caches beside them", async () => {
        const order: string[] = []
        const step = (name: string, ms: number) => async () => {
            order.push(`${name} start`)
            await new Promise((resolve) => setTimeout(resolve, ms))
            order.push(`${name} end`)
        }
        const cache = {}

        await Promise.all([
            inConversationTurn(cache, "c1", step("a", 10)),
            inConversationTurn(cache, "c1", step("b", 1)),
            inConversationTurn(cache, "c2", step("c", 1)),
            inConversationTurn({}, "c1", step("d", 1)),
        ])

        expect(order.indexOf("b start")).toBeGreaterThan(order.indexOf("a end"))
        expect(order.indexOf("c start")).toBeLessThan(order.indexOf("a end"))
        expect(order.indexOf("d start")).toBeLessThan(order.indexOf("a end"))
    })

    it("goes on after a turn that failed", async () => {
        const cache = {}

        await expect(inConversationTurn(cache, "c1", async () => Promise.reject(new Error("boom")))).rejects.toThrow("boom")
        expect(await inConversationTurn(cache, "c1", async () => "next")).toBe("next")
    })
})

describe("the notice's words", () => {
    const held = (overrides: Partial<Row> = {}): Row => ({ id: "m", author: "Bob", content: "", createdAt: AT, ...overrides })

    it("are the text, trimmed, before any attachment", () => {
        expect(noticePreview(held({ content: "  on se voit demain ?  ", attachments: [PHOTO] }))).toBe("on se voit demain ?")
    })

    it("say a photo, or how many", () => {
        const photos = (n: number) => Array.from({ length: n }, (_, i) => ({ ...PHOTO, id: `a${i}` }))
        const keys = (n: number) => Object.fromEntries(photos(n).map((a) => [a.id, keyOf(a.id, "image/webp")]))

        expect(noticePreview(held({ attachments: photos(1), attachmentKeys: keys(1) }))).toBe("📷 Photo")
        expect(noticePreview(held({ attachments: photos(3), attachmentKeys: keys(3) }))).toBe("📷 3 photos")
    })

    it("name a file by its real name, else count the files", () => {
        const pdf = { ...PHOTO, id: "f1" }

        expect(noticePreview(held({ attachments: [pdf], attachmentKeys: { f1: keyOf("f1", "application/pdf", "plan.pdf") } }))).toBe("📎 plan.pdf")
        expect(noticePreview(held({ attachments: [pdf] }))).toBe("📎 File")
        expect(
            noticePreview(held({ attachments: [PHOTO, pdf], attachmentKeys: { a1: keyOf("a1", "image/png"), f1: keyOf("f1", "application/pdf") } })),
        ).toBe("📎 2 files")
    })

    it("are nothing for what wasn't decrypted", () => {
        expect(noticePreview(held({ content: UNDECRYPTABLE_TEXT, undecrypted: true }))).toBeNull()
        expect(noticePreview(held({ content: UNDECRYPTABLE_TEXT }))).toBeNull()
        expect(noticePreview(held({ content: " " }))).toBeNull()
    })

    it("title a DM by its sender, a group by both, and say a message it couldn't read is new", () => {
        expect(messageNotice({ senderName: "Bob", preview: "hi" })).toEqual({ title: "Bob", body: "hi" })
        expect(messageNotice({ senderName: "Bob", groupName: "Hikers", preview: "📷 Photo" })).toEqual({ title: "Bob · Hikers", body: "📷 Photo" })
        expect(messageNotice({ senderName: "Bob", groupName: "Hikers", preview: null })).toEqual({ title: "Bob · Hikers", body: "New message" })
    })
})

describe("whether the notice shows", () => {
    const NOW = Date.parse(AT)
    const settings = (overrides: Partial<NotificationSettings> = {}): NotificationSettings => ({
        muteAll: false,
        muteAllUntil: null,
        mutedConversations: [],
        ...overrides,
    })

    it("shows in the background, never in front", () => {
        expect(showsMessageNotice(settings(), CONVERSATION, false, NOW)).toBe(true)
        expect(showsMessageNotice(settings(), CONVERSATION, true, NOW)).toBe(false)
    })

    it("stays quiet for a muted conversation or while everything is", () => {
        expect(showsMessageNotice(settings({ mutedConversations: [CONVERSATION] }), CONVERSATION, false, NOW)).toBe(false)
        expect(showsMessageNotice(settings({ muteAll: true }), CONVERSATION, false, NOW)).toBe(false)
        expect(showsMessageNotice(settings({ muteAll: true, muteAllUntil: NOW + 1000 }), CONVERSATION, false, NOW)).toBe(false)
    })

    it("shows again once a timed mute of everything ran out", () => {
        expect(showsMessageNotice(settings({ muteAll: true, muteAllUntil: NOW - 1 }), CONVERSATION, false, NOW)).toBe(true)
    })
})
