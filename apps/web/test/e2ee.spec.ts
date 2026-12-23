/**
 * E2EE integration tests — Phase 4b foundation.
 *
 * Drives the TS adapters end-to-end against the real `openmls-wasm`
 * bundle running under jsdom. No mocking of the WASM layer; this is
 * the same code path the browser will run.
 *
 * What's covered:
 * - Identity-key generation + fingerprint shape + signature chain.
 * - Two MlsAdapter instances simulate Alice + Bob: `createGroup`,
 *   `addMember`, `joinGroup`, encrypt → decrypt round-trip.
 *
 * What's not covered yet (intentional, lands in later 4b turns):
 * - IndexedDB storage round-trip (jsdom lacks IndexedDB; pull in
 *   `fake-indexeddb/auto` when `storage.adapter.ts` gets tested).
 */

import { beforeAll, describe, expect, it } from "vitest"

import { loadWasmModule } from "./setup/wasm"

import { NobleIdentityAdapter } from "@pinai/crypto/identity.adapter"
import { MlsAdapter } from "@pinai/mls/wasm.adapter"
import { asActorUri } from "@pinai/domain/models/identity"

import { FakeIssuers, credentialFor, testDevice } from "./setup/issuers"

/**
 * Load the openmls-wasm bytes from disk and compile them once. Reused
 * across every test in this file so each test only pays for adapter
 * init. Resolved against `process.cwd()` (vitest runs from the
 * project root) — `import.meta.url` is virtualised under jsdom and
 * `fileURLToPath` rejects it.
 */
let wasmModule: WebAssembly.Module

beforeAll(async () => {
    wasmModule = await loadWasmModule()
})

const issuers = new FakeIssuers()

async function makeAdapter(actorUri: string): Promise<MlsAdapter> {
    const a = new MlsAdapter()
    await a.initialize({ module_or_path: wasmModule } as never)
    const key = await a.generateSignatureKey()
    await a.setIdentity(credentialFor(testDevice(issuers, asActorUri(actorUri)), key), key)
    return a
}

describe("identity adapter", () => {
    const adapter = new NobleIdentityAdapter()

    it("generates a 60-char base32 fingerprint", () => {
        const k = adapter.generate()
        const fp = adapter.fingerprint(k.msk_public)
        expect(fp).toMatch(/^[A-Z2-7]{60}$/)
    })

    it("validates the SSK + USK signature chain it produced", () => {
        const k = adapter.generate()
        expect(adapter.validatePublicKeys(adapter.publicKeys(k))).toBe(true)
    })

    it("rejects a tampered SSK signature", () => {
        const k = adapter.generate()
        const pub = adapter.publicKeys(k)
        // Flip a bit in the SSK signature; validation must fail.
        const tampered = new Uint8Array(pub.ssk_signature)
        tampered[0] ^= 0x01
        expect(
            adapter.validatePublicKeys({ ...pub, ssk_signature: tampered }),
        ).toBe(false)
    })

    it("emits stable fingerprints (same MSK in → same fingerprint out)", () => {
        const k = adapter.generate()
        const a = adapter.fingerprint(k.msk_public)
        const b = adapter.fingerprint(k.msk_public)
        expect(a).toBe(b)
    })
})

describe("mls adapter — two-member round trip", () => {
    const conversationId = "00112233-4455-6677-8899-aabbccddeeff"

    it("alice founds, adds bob, exchanges one application message", async () => {
        const alice = await makeAdapter("https://idp.example.com/users/alice")
        const bob = await makeAdapter("https://idp.example.com/users/bob")

        // Bob publishes a KeyPackage; Alice claims it (in this test we
        // hand it over directly — the real flow goes through the IdP
        // key directory).
        const bobKeyPackageBytes = await bob.createKeyPackage()

        // Alice founds the group, adds Bob.
        await alice.createGroup(conversationId)
        const add = await alice.addMember(conversationId, bobKeyPackageBytes)
        await alice.mergePendingCommit(conversationId)

        // Bob joins from the welcome + ratchet tree.
        await bob.joinGroup(conversationId, add.welcome, add.ratchet_tree)

        expect(await alice.getEpoch(conversationId)).toBe(await bob.getEpoch(conversationId))

        // Alice encrypts → Bob decrypts.
        const plaintext = new TextEncoder().encode("hello bob, encrypted")
        const ciphertext = await alice.encryptApplication(conversationId, plaintext)

        const outcome = await bob.processMessage(conversationId, ciphertext)
        expect(outcome.kind).toBe("application")
        if (outcome.kind === "application") {
            expect(new TextDecoder().decode(outcome.plaintext)).toBe(
                "hello bob, encrypted",
            )
        }
    })

    it("export_secret returns matching bytes on both sides", async () => {
        const alice = await makeAdapter("https://idp.example.com/users/alice")
        const bob = await makeAdapter("https://idp.example.com/users/bob")
        const bobKp = await bob.createKeyPackage()
        await alice.createGroup(conversationId)
        const add = await alice.addMember(conversationId, bobKp)
        await alice.mergePendingCommit(conversationId)
        await bob.joinGroup(conversationId, add.welcome, add.ratchet_tree)

        const aliceKey = await alice.exportSecret(
            conversationId,
            "pinai/attachment-key/v1",
            new TextEncoder().encode("attachment-uuid-deadbeef"),
            32,
        )
        const bobKey = await bob.exportSecret(
            conversationId,
            "pinai/attachment-key/v1",
            new TextEncoder().encode("attachment-uuid-deadbeef"),
            32,
        )
        expect(aliceKey).toEqual(bobKey)
        expect(aliceKey.length).toBe(32)
    })
})

describe("mls adapter — what a device checks of a leaf", () => {
    const conversationId = "00112233-4455-6677-8899-aabbccddeeff"
    const bobActor = asActorUri("https://idp.example.com/users/bob")

    it("shows a KeyPackage's credential and the signature key its leaf carries", async () => {
        const bob = new MlsAdapter()
        await bob.initialize({ module_or_path: wasmModule } as never)
        const key = await bob.generateSignatureKey()
        const credential = credentialFor(testDevice(issuers, bobActor), key)
        await bob.setIdentity(credential, key)

        const leaf = await bob.inspectKeyPackage(await bob.createKeyPackage())

        expect(leaf).toEqual({ credential, signatureKey: key })
        await expect(bob.inspectKeyPackage(new Uint8Array([1, 2, 3]))).rejects.toThrow()
    })

    it("refuses to bind a signature key it doesn't hold", async () => {
        const bob = new MlsAdapter()
        await bob.initialize({ module_or_path: wasmModule } as never)
        const stranger = new Uint8Array(32).fill(3)

        await expect(bob.setIdentity(credentialFor(testDevice(issuers, bobActor), stranger), stranger)).rejects.toThrow()
    })

    it("hands the members a commit's new leaf, and lists each leaf with this device's own marked", async () => {
        const alice = await makeAdapter("https://idp.example.com/users/alice")
        const bob = await makeAdapter("https://idp.example.com/users/bob")
        const carol = await makeAdapter("https://idp.example.com/users/carol")
        await alice.createGroup(conversationId)
        const addBob = await alice.addMember(conversationId, await bob.createKeyPackage())
        await alice.mergePendingCommit(conversationId)
        await bob.joinGroup(conversationId, addBob.welcome, null)
        const carolsPackage = await carol.createKeyPackage()
        const addCarol = await alice.addMember(conversationId, carolsPackage)
        await alice.mergePendingCommit(conversationId)

        const outcome = await bob.processMessage(conversationId, addCarol.commit)

        const carolsLeaf = await carol.inspectKeyPackage(carolsPackage)
        expect(outcome).toEqual({ kind: "commit", leavesMet: [{ leafIndex: 2, own: false, ...carolsLeaf }], joiner: null, removed: [] })
        const leaves = await bob.groupLeaves(conversationId)
        expect(leaves.map((l) => [l.leafIndex, l.own])).toEqual([[0, false], [1, true], [2, false]])
        expect(await bob.ownLeafSignatureKey()).toEqual(leaves[1].signatureKey)
        expect(leaves[2].credential?.actor_uri).toBe("https://idp.example.com/users/carol")
    })

    it("puts a new credential in its own leaf, over the key the leaf carries", async () => {
        const alice = await makeAdapter("https://idp.example.com/users/alice")
        const bob = await makeAdapter("https://idp.example.com/users/bob")
        await alice.createGroup(conversationId)
        const add = await alice.addMember(conversationId, await bob.createKeyPackage())
        await alice.mergePendingCommit(conversationId)
        await bob.joinGroup(conversationId, add.welcome, null)
        const [own] = await alice.groupLeaves(conversationId)
        const renewed = credentialFor(testDevice(issuers, asActorUri("https://idp.example.com/users/alice")), own.signatureKey)

        const { commit } = await alice.updateOwnCredential(conversationId, renewed)
        await alice.mergePendingCommit(conversationId)
        const outcome = await bob.processMessage(conversationId, commit)

        expect(outcome).toEqual({
            kind: "commit",
            leavesMet: [{ leafIndex: 0, own: false, credential: renewed, signatureKey: own.signatureKey }],
            joiner: null,
            removed: [],
        })
        const after = await bob.processMessage(
            conversationId,
            await alice.encryptApplication(conversationId, new TextEncoder().encode("same key")),
        )
        expect(after.kind).toBe("application")
    })
})

describe("mls adapter — a device joining by external commit", () => {
    const conversationId = "00112233-4455-6677-8899-aabbccddeeff"
    const otherConversation = "ffeeddcc-bbaa-9988-7766-554433221100"

    /** Alice's group with Bob, and the GroupInfo its last commit came with. */
    async function aliceWithBob() {
        const alice = await makeAdapter("https://idp.example.com/users/alice")
        const bob = await makeAdapter("https://idp.example.com/users/bob")
        await alice.createGroup(conversationId)
        const add = await alice.addMember(conversationId, await bob.createKeyPackage())
        await alice.mergePendingCommit(conversationId)
        await bob.joinGroup(conversationId, add.welcome, null)
        return { alice, bob, groupInfo: add.group_info }
    }

    it("comes with every commit: the GroupInfo of the epoch it opens", async () => {
        const { alice, bob } = await aliceWithBob()
        const carol = await makeAdapter("https://idp.example.com/users/carol")
        const laptop = await makeAdapter("https://idp.example.com/users/alice")

        for (const commit of [
            async () => alice.addMember(conversationId, await carol.createKeyPackage()),
            () => alice.removeMember(conversationId, 2),
            () => alice.update(conversationId),
        ]) {
            const out = await commit()
            await alice.mergePendingCommit(conversationId)
            await bob.processMessage(conversationId, out.commit)

            const join = await laptop.joinByExternalCommit(conversationId, out.group_info)
            expect(join.epoch).toBe((await alice.getEpoch(conversationId)) + 1n)
            await laptop.clearPendingCommit(conversationId)
        }
    })

    it("is pending until the DS took it, shows the tree it makes, and then reads and is read", async () => {
        const { alice, bob, groupInfo } = await aliceWithBob()
        const laptop = await makeAdapter("https://idp.example.com/users/alice")

        const join = await laptop.joinByExternalCommit(conversationId, groupInfo)

        expect(await laptop.hasGroup(conversationId)).toBe(false)
        expect(await laptop.knownGroupIds()).toEqual([])
        const outcome = await bob.processMessage(conversationId, join.commit)
        await alice.processMessage(conversationId, join.commit)
        await laptop.mergePendingCommit(conversationId)
        expect(await laptop.hasGroup(conversationId)).toBe(true)
        expect(await laptop.getEpoch(conversationId)).toBe(join.epoch)
        expect(join.leaves).toEqual(await laptop.groupLeaves(conversationId))
        const own = (await laptop.groupLeaves(conversationId)).find((leaf) => leaf.own)!
        expect(outcome).toEqual({ kind: "commit", leavesMet: [{ ...own, own: false }], joiner: { ...own, own: false }, removed: [] })
        expect(own.credential?.actor_uri).toBe("https://idp.example.com/users/alice")
        const hello = await laptop.encryptApplication(conversationId, new TextEncoder().encode("back"))
        expect(await bob.processMessage(conversationId, hello)).toMatchObject({ kind: "application" })
        const reply = await bob.encryptApplication(conversationId, new TextEncoder().encode("welcome back"))
        expect(await laptop.processMessage(conversationId, reply)).toMatchObject({ kind: "application" })
    })

    it("leaves nothing once refused, and can be tried again", async () => {
        const { bob, groupInfo } = await aliceWithBob()
        const laptop = await makeAdapter("https://idp.example.com/users/alice")
        await laptop.joinByExternalCommit(conversationId, groupInfo)

        await laptop.clearPendingCommit(conversationId)

        expect(await laptop.hasGroup(conversationId)).toBe(false)
        const again = await laptop.joinByExternalCommit(conversationId, groupInfo)
        await bob.processMessage(conversationId, again.commit)
        await laptop.mergePendingCommit(conversationId)
        expect(await laptop.getEpoch(conversationId)).toBe(await bob.getEpoch(conversationId))
    })

    it("is refused removing a leaf of another account than its joiner's, and taken removing one of its own account's", async () => {
        const { alice, bob } = await aliceWithBob()
        const carol = await makeAdapter("https://idp.example.com/users/carol")
        const addCarol = await alice.addMember(conversationId, await carol.createKeyPackage())
        await alice.mergePendingCommit(conversationId)
        await bob.processMessage(conversationId, addCarol.commit)
        // A join over the key of a leaf in the tree removes that leaf: Carol's, here.
        const key = await carol.getDeviceSignaturePublicKey()
        const epoch = await bob.getEpoch(conversationId)

        const mallory = credentialFor(testDevice(issuers, asActorUri("https://idp.example.com/users/mallory")), key)
        await carol.setIdentity(mallory, key)
        const intruding = await carol.joinByExternalCommit(conversationId, addCarol.group_info)
        await expect(bob.processMessage(conversationId, intruding.commit)).rejects.toThrow(/another account/)
        expect(await bob.getEpoch(conversationId)).toBe(epoch)
        expect(await bob.groupLeaves(conversationId)).toHaveLength(3)
        await carol.clearPendingCommit(conversationId)

        const carolAgain = credentialFor(testDevice(issuers, asActorUri("https://idp.example.com/users/carol")), key)
        await carol.setIdentity(carolAgain, key)
        const rejoining = await carol.joinByExternalCommit(conversationId, addCarol.group_info)
        const outcome = await bob.processMessage(conversationId, rejoining.commit)

        expect(outcome).toMatchObject({ kind: "commit", joiner: { leafIndex: 2, credential: carolAgain } })
        expect((await bob.groupLeaves(conversationId)).map((leaf) => leaf.credential?.device_id)).toEqual(
            expect.arrayContaining([carolAgain.device_id]),
        )
        expect(await bob.groupLeaves(conversationId)).toHaveLength(3)
    })

    it("refuses a GroupInfo of another group, and a group it holds or is joining", async () => {
        const { alice, groupInfo } = await aliceWithBob()
        const laptop = await makeAdapter("https://idp.example.com/users/alice")

        await expect(laptop.joinByExternalCommit(otherConversation, groupInfo)).rejects.toThrow()
        await expect(laptop.joinByExternalCommit(conversationId, new Uint8Array([1, 2, 3]))).rejects.toThrow()
        await expect(alice.joinByExternalCommit(conversationId, groupInfo)).rejects.toThrow()
        await laptop.joinByExternalCommit(conversationId, groupInfo)
        await expect(laptop.joinByExternalCommit(conversationId, groupInfo)).rejects.toThrow()
    })
})
