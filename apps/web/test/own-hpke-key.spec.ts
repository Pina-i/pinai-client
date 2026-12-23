/**
 * An instance from before devices had an HPKE key takes a registration and drops the key, saying
 * nothing: updated since, it lists the device without one, no code approves from it, and the device
 * believes itself registered. Each start reads the device's own row and sends the same keys again.
 */
import { afterEach, describe, expect, it, vi } from "vitest"

import { parseDeviceList } from "@pinai/api/device-directory/device-directory-api.adapter"
import { lacksOwnHpkeKey, type DeviceListEntry } from "@pinai/domain/models/device"
import { IdpError } from "@pinai/domain/models/idp-error"
import { startThisDeviceUseCase } from "@pinai/domain/usecases/e2ee/start-this-device.usecase"

import { ACTOR, FakeHistoryIdp, IDP, historyDevice } from "./setup/history-idp"
import { FakeIssuers, listedDevice, testDevice } from "./setup/issuers"

const issuers = new FakeIssuers()

afterEach(() => {
    vi.restoreAllMocks()
})

describe("a device the instance lists without its HPKE key", () => {
    const device = testDevice(issuers, ACTOR)
    const row = listedDevice(device)
    const own = { rootKey: device.rootKey.publicKey, hpkeKey: row.hpke_public_key as Uint8Array }
    const lacks = (...rows: DeviceListEntry[]) => lacksOwnHpkeKey(rows, device.deviceId, own)

    it("is one listed with none, or with another", () => {
        expect(lacks({ ...row, hpke_public_key: null })).toBe(true)
        expect(lacks({ ...row, hpke_public_key: new Uint8Array(32) })).toBe(true)
        expect(lacks(row)).toBe(false)
    })

    it("is never judged on an instance that still lists no such key", () => {
        const { hpke_public_key: _key, hpke_key_signature: _signature, ...older } = {
            device_id: device.deviceId,
            drk_public_key: btoa(String.fromCharCode(...own.rootKey)),
            hpke_public_key: null,
            hpke_key_signature: null,
        }
        expect(lacks(...parseDeviceList({ devices: [older] }).devices)).toBe(false)
        expect(lacks(...parseDeviceList({ devices: [{ ...older, hpke_public_key: null }] }).devices)).toBe(true)
    })

    it("isn't one revoked, not listed, listed twice, or under another root key", () => {
        const none = { ...row, hpke_public_key: null }
        expect(lacks({ ...none, revoked_at: "2026-11-04T00:00:00Z" })).toBe(false)
        expect(lacks(listedDevice(testDevice(issuers, ACTOR), [], { hpke_public_key: null }))).toBe(false)
        expect(lacks(none, none)).toBe(false)
        expect(lacks({ ...none, drk_public_key: new Uint8Array(32) })).toBe(false)
        expect(lacks({ ...none, drk_public_key: null })).toBe(false)
    })
})

describe("a device starting", () => {
    /** A laptop as the instance lists it, `again` counting the registrations sent whatever the device believes. */
    function laptop(listed: (row: DeviceListEntry) => DeviceListEntry[]) {
        const idp = new FakeHistoryIdp()
        const device = historyDevice(idp, "laptop")
        const { deviceId, rootKey, hpkeKey } = device.storage
        const attested = { actorUri: ACTOR, deviceId, rootKey, attestation: issuers.attest(ACTOR, deviceId, rootKey.publicKey) }
        const row = listedDevice(attested, [], { hpke_public_key: hpkeKey.publicKey })
        vi.spyOn(device.e2ee, "hasLocalIdentity").mockResolvedValue(true)
        const listDevices = vi.fn(async () => ({ devices: listed(row) }))
        const deps = { ...device.deps, deviceDirectoryPort: { ...device.deps.deviceDirectoryPort, listDevices } }
        const again = () => vi.mocked(device.e2ee.registerDevice).mock.calls.filter((call) => call[3]?.again).length
        return { idp, device, listDevices, again, start: () => startThisDeviceUseCase(deps)(IDP, device.token, ACTOR) }
    }

    it("sends its registration again when its HPKE key is missing, once its session is named", async () => {
        const { idp, again, start } = laptop((row) => [{ ...row, hpke_public_key: null }])

        expect(await start()).toEqual({ linked: true })

        expect(again()).toBe(1)
        expect(idp.log).toEqual(["register device", "name session", "register device", "read key"])
    })

    it("sends nothing more when it is listed as registered", async () => {
        const { again, start } = laptop((row) => [row])

        expect(await start()).toEqual({ linked: true })

        expect(again()).toBe(0)
    })

    it("holds nothing up when the list can't be read or the registration fails, and says so", async () => {
        const unread = laptop((row) => [row])
        const unreachable = new TypeError("Failed to fetch")
        unread.listDevices.mockRejectedValue(unreachable)
        expect(await unread.start()).toEqual({ linked: true, registrationFailure: unreachable })
        expect(unread.idp.log).toContain("read key")

        const refused = laptop((row) => [{ ...row, hpke_public_key: null }])
        const failure = new IdpError(500, "internal_error", "Down")
        vi.mocked(refused.device.e2ee.registerDevice).mockImplementation(async (_idp, _token, _actor, options) => {
            if (options?.again) throw failure
        })
        expect(await refused.start()).toEqual({ linked: true, registrationFailure: failure })
        expect(refused.idp.log).toContain("read key")
    })

    it("leaves a session naming another device to signing in again", async () => {
        const { device, start } = laptop((row) => [{ ...row, hpke_public_key: null }])
        const mismatch = new IdpError(403, "device_mismatch", "This session signed in another device")
        vi.mocked(device.e2ee.registerDevice).mockImplementation(async (_idp, _token, _actor, options) => {
            if (options?.again) throw mismatch
        })

        await expect(start()).rejects.toBe(mismatch)
    })
})
