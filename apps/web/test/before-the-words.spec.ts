/**
 * What a device reads and sends before it holds the account's 24 words (`identity-provider/specs/e2ee.md § 3.8`): one let
 * in by a code is in the app before its approver's share comes. It keeps those messages for the archive and saves them
 * once it holds the words. Real E2EE engines over fakes keeping the IdP's rules.
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"

import { archivedText, restoredMessages } from "@pinai/domain/models/history-archive"
import { acceptHistoryShareUseCase } from "@pinai/domain/usecases/e2ee/accept-history-share.usecase"
import { checkHistoryKeyUseCase } from "@pinai/domain/usecases/e2ee/check-history-key.usecase"
import type { MlsAdapter } from "@pinai/mls/wasm.adapter"

import { ACTOR, IDP, nameSession } from "./setup/history-idp"
import { FakeIssuers } from "./setup/issuers"
import { CONVERSATION, bundleHpke, sharingAccount, type SharingAccount, type SharingDevice } from "./setup/key-shares"

const BOB = { address: "bob_a1b2c@idp.test", displayName: "Bob" }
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
