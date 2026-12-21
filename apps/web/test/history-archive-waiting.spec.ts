/**
 * What waits for the history archive outlives the run that queued it: a message pushed to a killed
 * phone, decrypted by a task the system kills next, or a tab closed before its flush. The entries
 * are kept in a sealed row of their own — here the real one, in IndexedDB under a WebCrypto key —,
 * changed by id so two tabs keep each other's, and go out by the usual rules at the next run, once.
 * Every way an entry leaves the queue leaves the row too.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import "fake-indexeddb/auto"

import { WebCryptoDeviceKeyAdapter } from "@/adapters/e2ee/device-key.adapter"
import { IdbKeyValueStore } from "@/adapters/storage/idb-key-value-store.adapter"
import { SealedStorage, type E2eeStorage } from "@pinai/crypto/sealed-storage"
import { ARCHIVE_BUFFER_LIMIT, archivedText } from "@pinai/domain/models/history-archive"
import { IdpError } from "@pinai/domain/models/idp-error"
import type { ArchiveEntry } from "@pinai/domain/ports/history-archive.port"
import { bootstrapFirstDeviceUseCase } from "@pinai/domain/usecases/e2ee/bootstrap-first-device.usecase"
import { checkHistoryKeyUseCase } from "@pinai/domain/usecases/e2ee/check-history-key.usecase"

import { ACTOR, FakeHistoryIdp, IDP, MemoryHistoryStorage, historyDevice, nameSession, publishingDevice } from "./setup/history-idp"

const SENDER = { address: "bob_a1b2c@idp.test", displayName: "Bob" }
const C1 = "11112222-3333-4444-5555-666677778888"
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`
const range = (from: number, to: number) => Array.from({ length: to - from }, (_, i) => from + i)

let databases = 0
const opened: IdbKeyValueStore[] = []

/** The device's rows in memory but the archive's waiting entries, sealed in IndexedDB; each run a new instance over them. */
class SealedRowStorage extends MemoryHistoryStorage {
    readonly database = `archive-waiting-${++databases}`

    private sealed(): SealedStorage {
        const kv = new IdbKeyValueStore(this.database)
        opened.push(kv)
        return new SealedStorage(kv, new WebCryptoDeviceKeyAdapter(kv))
    }

    override asStorage(): E2eeStorage {
        const sealed = this.sealed()
        return {
            ...super.asStorage(),
            loadArchiveWaiting: () => sealed.loadArchiveWaiting(),
            changeArchiveWaiting: (change) => sealed.changeArchiveWaiting(change),
            clear: () => sealed.clear(),
        }
    }

    /** The row's ids, as the next run reads them. */
    async row(): Promise<string[]> {
        return (await this.sealed().loadArchiveWaiting()).map((e) => e.entryId)
    }

    rawRow(): IdbKeyValueStore {
        const kv = new IdbKeyValueStore(this.database)
        opened.push(kv)
        return kv
    }

    /** The history key's collection's row keys, raw: where an unreadable row is set aside. */
    rowKeys(): Promise<string[]> {
        return new Promise((resolve, reject) => {
            const req = indexedDB.open(this.database)
            req.onerror = () => reject(req.error)
            req.onsuccess = () => {
                const keys = req.result.transaction("recovery_passphrase", "readonly").objectStore("recovery_passphrase").getAllKeys()
                keys.onsuccess = () => {
                    req.result.close()
                    resolve(keys.result as string[])
                }
                keys.onerror = () => reject(keys.error)
            }
        })
    }
}

type Device = ReturnType<typeof historyDevice>

const flushing: Device[] = []

beforeEach(() => {
    // The flusher's 2-second timer never fires by itself: every flush here is one the test asks for.
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] })
})

afterEach(() => {
    for (const device of flushing.splice(0)) device.e2ee.stopFlushing()
    for (const kv of opened.splice(0)) kv.close()
    vi.useRealTimers()
    vi.restoreAllMocks()
})

function queue(device: Device, ids: number[]): void {
    for (const n of ids) device.e2ee.bufferForArchive(C1, id(n), archivedText(SENDER, "2026-11-01T10:00:00Z", { text: `m${n}` }, undefined))
}

const kept = (device: Device) => device.e2ee.archiveBufferKept()
const flush = (device: Device) => device.e2ee["flushArchiveNow"]()
const saved = (idp: FakeHistoryIdp) => [...idp.archive.keys()].sort()
const uploaded = (idp: FakeHistoryIdp) => idp.uploads.flatMap((u) => u.ids).sort()

/** An account whose laptop set generation 1, approved and reported; nothing flushing yet. */
async function account() {
    const idp = new FakeHistoryIdp()
    const storage = new SealedRowStorage()
    const laptop = historyDevice(idp, "laptop", storage)
    const outcome = await bootstrapFirstDeviceUseCase(laptop.deps)({ idpUrl: IDP, accessToken: laptop.token, actorUri: ACTOR })
    if (outcome.kind !== "holds") throw new Error("the first device didn't set the key")
    return { idp, laptop, storage }
}

/** The next run of the app over `storage`: its session named, its flusher started, the flow's check not yet run. */
async function nextRun(idp: FakeHistoryIdp, storage: SealedRowStorage): Promise<Device> {
    const device = historyDevice(idp, "laptop", storage)
    await nameSession(device)
    flushing.push(device)
    device.e2ee.startFlushing(IDP, () => device.token)
    return device
}

const check = (device: Device) => checkHistoryKeyUseCase(device.deps)(IDP, device.token, ACTOR)

describe("entries kept across runs", () => {
    it("keeps what a run queued and never flushed, and saves it once at the next run's check", async () => {
        const { idp, storage } = await account()
        // The task a pushed message wakes: no flow, no flusher, killed once it is done.
        const headless = historyDevice(idp, "laptop", storage)
        queue(headless, [1, 2])
        await kept(headless)
        expect(await storage.row()).toEqual([id(1), id(2)])

        const app = await nextRun(idp, storage)
        await flush(app)
        expect(idp.uploads).toEqual([])

        await check(app)
        await flush(app)
        expect(saved(idp)).toEqual([id(1), id(2)])
        expect(idp.uploads).toHaveLength(1)
        await kept(app)
        expect(await storage.row()).toEqual([])

        queue(app, [1])
        await flush(app)
        const later = await nextRun(idp, storage)
        await check(later)
        await flush(later)
        expect(idp.uploads).toHaveLength(1)
    })

    it("puts what a run before left ahead of this run's entries, each id once", async () => {
        const { idp, storage } = await account()
        const headless = historyDevice(idp, "laptop", storage)
        queue(headless, [1, 2])
        await kept(headless)

        const app = await nextRun(idp, storage)
        queue(app, [2, 3])
        await check(app)
        await flush(app)
        expect(idp.uploads).toEqual([{ generation: 1, ids: [id(1), id(2), id(3)] }])
    })

    it("two tabs over one storage keep each other's entries", async () => {
        const { idp, storage } = await account()
        const first = historyDevice(idp, "laptop", storage)
        const second = historyDevice(idp, "laptop", storage)

        queue(first, [1])
        await kept(first)
        queue(second, [2])
        await kept(second)
        queue(first, [3])
        await kept(first)
        expect((await storage.row()).sort()).toEqual([id(1), id(2), id(3)])

        const app = await nextRun(idp, storage)
        await check(app)
        await flush(app)
        expect(uploaded(idp)).toEqual([id(1), id(2), id(3)])
    })
})

describe("the row follows the queue", () => {
    it("loses what was uploaded", async () => {
        const { idp, storage } = await account()
        const app = await nextRun(idp, storage)
        await check(app)
        queue(app, [1, 2])
        await flush(app)
        await kept(app)
        expect(saved(idp)).toEqual([id(1), id(2)])
        expect(await storage.row()).toEqual([])
    })

    it("loses a batch the IdP refused for good", async () => {
        const { idp, storage } = await account()
        const app = await nextRun(idp, storage)
        await check(app)
        vi.spyOn(idp, "uploadBatch").mockRejectedValueOnce(new IdpError(403, "forbidden", "not a member"))
        queue(app, [1, 2])
        await flush(app)
        await kept(app)
        expect(await storage.row()).toEqual([])

        const later = await nextRun(idp, storage)
        await check(later)
        await flush(later)
        expect(idp.uploads).toEqual([])
    })

    it("keeps a batch that failed in transit", async () => {
        const { idp, storage } = await account()
        const app = await nextRun(idp, storage)
        await check(app)
        vi.spyOn(idp, "uploadBatch").mockRejectedValueOnce(new TypeError("Failed to fetch"))
        queue(app, [1, 2])
        await flush(app)
        await kept(app)
        expect(await storage.row()).toEqual([id(1), id(2)])
    })

    it(`loses the oldest past ${ARCHIVE_BUFFER_LIMIT}`, async () => {
        const { idp, storage } = await account()
        const headless = historyDevice(idp, "laptop", storage)
        queue(headless, range(0, ARCHIVE_BUFFER_LIMIT + 2))
        await kept(headless)
        const row = await storage.row()
        expect(row).toHaveLength(ARCHIVE_BUFFER_LIMIT)
        expect(row).not.toContain(id(0))
        expect(row).not.toContain(id(1))

        const app = await nextRun(idp, storage)
        await check(app)
        await flush(app)
        expect(uploaded(idp)).toEqual(range(2, ARCHIVE_BUFFER_LIMIT + 2).map(id).sort())
    })

    it("loses everything once the standing no longer queues: a device without the words", async () => {
        const { idp } = await account()
        const storage = new SealedRowStorage()
        const phone = historyDevice(idp, "phone", storage)
        queue(phone, [1, 2])
        await kept(phone)
        expect(await storage.row()).toEqual([id(1), id(2)])

        expect((await phone.e2ee.checkHistoryKey(IDP, phone.token)).kind).toBe("no-passphrase")
        await kept(phone)
        expect(await storage.row()).toEqual([])
    })

    it("drops from a run before what the standing no longer queues, as it reads them", async () => {
        const { idp } = await account()
        const storage = new SealedRowStorage()
        const headless = historyDevice(idp, "phone", storage)
        queue(headless, [1])
        await kept(headless)

        const phone = historyDevice(idp, "phone", storage)
        await phone.e2ee.checkHistoryKey(IDP, phone.token)
        await flush(phone)
        await kept(phone)
        expect(await storage.row()).toEqual([])
        expect(phone.e2ee["archiveBuffer"]).toEqual([])
    })

    it("loses what a re-archive batch stands for", async () => {
        const { idp, storage } = await account()
        const app = await nextRun(idp, storage)
        await check(app)
        app.e2ee.stopFlushing()
        queue(app, [1, 2])
        const envelope = archivedText(SENDER, "2026-11-01T10:00:00Z", { text: "m1" }, undefined)
        const sealed = await app.e2ee.sealForRearchive(1, [
            { conversationId: C1, id: id(1), envelope, position: { conversationId: C1, at: 0, messageId: id(1), part: 0 }, closesMessage: true },
        ])
        expect(sealed?.entries.map((e: ArchiveEntry) => e.id)).toEqual([id(1)])
        await kept(app)
        expect(await storage.row()).toEqual([id(2)])
    })

    it("is gone with a wipe, a write still waiting included", async () => {
        const { idp, storage } = await account()
        const device = await publishingDevice(idp, "laptop", storage)
        queue(device, [1])
        await kept(device)
        queue(device, [2])
        await device.e2ee.wipeLocalDevice()
        await kept(device)
        expect(await storage.row()).toEqual([])
    })
})

describe("a row that won't open", () => {
    it("is set aside, and receiving goes on: the new entry kept and saved", async () => {
        const { idp, storage } = await account()
        await storage.rawRow().put("recovery_passphrase", "archive_waiting", Uint8Array.from({ length: 64 }, (_, i) => i))

        const headless = historyDevice(idp, "laptop", storage)
        queue(headless, [1])
        await kept(headless)
        expect(await storage.row()).toEqual([id(1)])
        expect((await storage.rowKeys()).filter((key) => key.startsWith("archive_waiting:unreadable:"))).toHaveLength(1)

        const app = await nextRun(idp, storage)
        await check(app)
        await flush(app)
        expect(saved(idp)).toEqual([id(1)])
    })
})
