/**
 * What a device reads and sends before it holds the account's 24 words (`identity-provider/specs/e2ee.md § 3.8`): one let
 * in by a code is in the app before its approver's share comes. It keeps those messages for the archive and saves them
 * once it holds the words. A device that dropped them — a version from before — saves them once from its own copy: those
 * dated while it was without the words, never the rest, so a backup the user cleared stays cleared. Real E2EE engines
 * over fakes keeping the IdP's rules.
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"

import type { DeviceListEntry } from "@pinai/domain/models/device"
import { archivedText, restoredMessages } from "@pinai/domain/models/history-archive"
import { timeWithoutWords, type CachedMessage } from "@pinai/domain/models/history-rearchive"
import { IdpError } from "@pinai/domain/models/idp-error"
import { acceptHistoryShareUseCase } from "@pinai/domain/usecases/e2ee/accept-history-share.usecase"
import { catchArchiveUpUseCase } from "@pinai/domain/usecases/e2ee/catch-archive-up.usecase"
import { checkHistoryKeyUseCase } from "@pinai/domain/usecases/e2ee/check-history-key.usecase"
import type { MlsAdapter } from "@pinai/mls/wasm.adapter"

import { ACTOR, IDP, nameSession } from "./setup/history-idp"
import { FakeIssuers } from "./setup/issuers"
import { CONVERSATION, bundleHpke, sharingAccount, type SharingAccount, type SharingDevice } from "./setup/key-shares"

const ME = "alice@idp.test"
const BOB = { address: "bob_a1b2c@idp.test", displayName: "Bob" }
const MINUTE = 60_000
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`

const issuers = new FakeIssuers()
let hpke: MlsAdapter
const flushing: SharingDevice[] = []

beforeAll(async () => {
    hpke = await bundleHpke()
})
beforeEach(() => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined)
})
afterEach(() => {
    for (const device of flushing.splice(0)) device.e2ee.stopFlushing()
    vi.restoreAllMocks()
})

const check = (device: SharingDevice) => checkHistoryKeyUseCase(device.deps)(IDP, device.token, ACTOR)
const accept = (device: SharingDevice) => acceptHistoryShareUseCase(device.deps)(IDP, device.token, ACTOR)
const flush = (device: SharingDevice) => device.e2ee["flushArchiveNow"]()
const saved = (a: SharingAccount) => [...a.idp.archive.keys()].sort()

function runs(device: SharingDevice): SharingDevice {
    flushing.push(device)
    device.e2ee.startFlushing(IDP, () => device.token)
    return device
}

function reads(device: SharingDevice, ids: number[]): void {
    for (const n of ids) {
        device.e2ee.bufferForArchive(CONVERSATION, id(n), archivedText(BOB, new Date().toISOString(), { text: `m${n}` }, undefined))
    }
}

/** A phone the laptop let in by a code, its words not come yet. */
async function letIn() {
    const a = await sharingAccount(hpke, issuers)
    await a.handshake(a.phone, a.laptop)
    expect(await check(a.phone)).toMatchObject({ kind: "no-passphrase" })
    return a
}

/** The laptop's share, sent at its next look at the list, and taken. */
async function wordsCome(a: SharingAccount, phone = a.phone) {
    await a.refresh(a.laptop)
    expect(await accept(phone)).toMatchObject({ kind: "kept" })
}

describe("messages read before the words come", () => {
    it("wait on the device, and are saved once it holds the words", async () => {
        const a = await letIn()
        const phone = runs(a.phone)
        reads(phone, [1, 2])
        await flush(phone)
        expect(a.idp.uploads).toEqual([])

        await wordsCome(a)
        await flush(phone)

        expect(saved(a)).toEqual([id(1), id(2)])
        const { entries } = await a.laptop.e2ee.restoreHistory(IDP, a.laptop.token)
        expect(restoredMessages(entries).map((m) => m.text)).toEqual(["m1", "m2"])
    })

    it("wait through a restart, the key checked again without them", async () => {
        const a = await letIn()
        reads(a.phone, [1])
        await a.phone.e2ee.archiveBufferKept()

        const next = runs(a.device("phone", a.phone.storage))
        a.net.alsoSignedIn(next.token, next)
        await nameSession(next)
        expect(await check(next)).toMatchObject({ kind: "no-passphrase" })
        await flush(next)
        reads(next, [2])
        await wordsCome(a, next)
        await flush(next)

        expect(saved(a)).toEqual([id(1), id(2)])
    })
})

describe("when a device was without the words", () => {
    const at = (minute: number) => new Date(Date.UTC(2026, 11, 23, 14, minute)).toISOString()
    const device = (device_id: string, paired: number, approvals: Array<[generation: number, minute: number]>) =>
        ({
            device_id,
            paired_at: at(paired),
            approvals: approvals.map(([generation, minute]) => ({ by: "passphrase", generation, signature: new Uint8Array(), created_at: at(minute) })),
        }) as unknown as DeviceListEntry
    const between = (from: number, to: number) => ({ from: Date.parse(at(from)), to: Date.parse(at(to)) })

    it("goes from its sign-in to its own approval by them", () => {
        const devices = [device("desktop", 0, [[1, 1]]), device("browser", 31, [[1, 53]])]
        expect(timeWithoutWords(devices, "browser", 1)).toEqual(between(31, 53))
    })

    it("starts with the generation for a device signed in before it, and is empty on the one that set it", () => {
        const devices = [device("desktop", 0, [[1, 1], [2, 40]]), device("browser", 5, [[2, 50]])]
        expect(timeWithoutWords(devices, "browser", 2)).toEqual(between(40, 50))
        expect(timeWithoutWords(devices, "desktop", 2)).toEqual(between(40, 40))
    })

    it("isn't known until the list shows its approval under that generation", () => {
        const devices = [device("desktop", 0, [[2, 40]]), device("browser", 5, [[1, 6]])]
        expect(timeWithoutWords(devices, "browser", 2)).toBeNull()
        expect(timeWithoutWords(devices, "tablet", 2)).toBeNull()
    })
})

describe("catching the archive up from the device's own copy", () => {
    const now = Date.now()
    const message = (n: number, minutesAgo: number, more: Partial<CachedMessage> = {}): CachedMessage => ({
        id: id(n),
        author: "Bob",
        authorAddress: BOB.address,
        content: `m${n}`,
        createdAt: new Date(now - minutesAgo * MINUTE).toISOString(),
        ...more,
    })
    const catchUp = (device: SharingDevice, messages: CachedMessage[], token: () => string | null = () => device.token) =>
        catchArchiveUpUseCase(
            { idpUrl: IDP, accessToken: token },
            {
                e2ee: device.e2ee,
                deviceDirectory: device.deps.deviceDirectoryPort,
                localHistory: async () => ({ me: ME, conversations: { [CONVERSATION]: messages } }),
                sleep: async () => undefined,
            },
        )

    /** The phone signed in an hour ago and only now holds the words; `first` is when the laptop set them. */
    async function heldLate(first = 24 * 60) {
        const a = await letIn()
        const row = (device: SharingDevice) => a.net.rows.get(device.storage.deviceId) as DeviceListEntry
        row(a.phone).paired_at = new Date(now - 60 * MINUTE).toISOString()
        for (const approval of row(a.laptop).approvals) approval.created_at = new Date(now - first * MINUTE).toISOString()
        await wordsCome(a)
        return a
    }

    it("saves what it read while it was without the words, reactions with it, and nothing from before", async () => {
        const a = await heldLate()
        const reaction = { reactions: [{ emoji: "👍", count: 1, reacted: false }] }

        await catchUp(a.phone, [message(1, 3 * 60), message(2, 50), message(3, 20, reaction), message(4, 10, { undecrypted: true })])

        const { entries, skipped } = await a.laptop.e2ee.restoreHistory(IDP, a.laptop.token)
        expect(skipped).toBe(0)
        expect(restoredMessages(entries).map((m) => [m.id, m.text, m.reactionSnapshot?.reactions.length ?? 0])).toEqual([
            [id(2), "m2", 0],
            [id(3), "m3", 1],
        ])
    })

    it("runs once a generation: a backup cleared after stays cleared", async () => {
        const a = await heldLate()
        const messages = [message(1, 30)]
        await catchUp(a.phone, messages)
        expect(saved(a)).toEqual([id(1)])

        await a.idp.wipeArchive(IDP, a.phone.token)
        await catchUp(a.phone, messages)

        expect(saved(a)).toEqual([])
        expect(a.phone.storage.archiveCaughtUp).toBe(1)
    })

    it("sends nothing from the device that set the words", async () => {
        const a = await heldLate(30)
        await catchUp(a.laptop, [message(1, 31), message(2, 29)])

        expect(a.idp.uploads).toEqual([])
        expect(a.laptop.storage.archiveCaughtUp).toBe(1)
    })

    it("does nothing without the words, nor signed out, and leaves it for later", async () => {
        const a = await letIn()
        await catchUp(a.phone, [message(1, 0)])
        await wordsCome(a)
        await catchUp(a.phone, [message(1, 0)], () => null)

        expect(a.idp.uploads).toEqual([])
        expect(a.phone.storage.archiveCaughtUp).toBeNull()
    })

    it("cut short by an instance out of reach, sends it all again at the next call", async () => {
        const a = await heldLate()
        const messages = Array.from({ length: 60 }, (_, n) => message(n + 1, 30))
        const upload = vi.spyOn(a.idp, "uploadBatch")
        upload.mockImplementationOnce(a.idp.uploadBatch.bind(a.idp)).mockRejectedValueOnce(new IdpError(503, "unavailable", "down"))

        await expect(catchUp(a.phone, messages)).rejects.toMatchObject({ status: 503 })
        expect(a.phone.storage.archiveCaughtUp).toBeNull()
        await catchUp(a.phone, messages)

        expect(saved(a)).toHaveLength(60)
        expect(a.phone.storage.archiveCaughtUp).toBe(1)
    })

    it("goes past a batch the instance refuses for good", async () => {
        const a = await heldLate()
        const messages = Array.from({ length: 60 }, (_, n) => message(n + 1, 30))
        vi.spyOn(a.idp, "uploadBatch").mockRejectedValueOnce(new IdpError(403, "access_denied", "not a member"))

        await catchUp(a.phone, messages)

        expect(saved(a)).toHaveLength(10)
        expect(a.phone.storage.archiveCaughtUp).toBe(1)
    })
})
