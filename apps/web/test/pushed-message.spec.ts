/**
 * A message pushed to a phone (`identity-provider/specs/push.md § 6`): the instance's own seals, copied from its tests
 * (`fixtures/push-message-seal.json`, never regenerated here), opened with the bundle's HPKE under the device's key and
 * `aad` only; what opens read strictly.
 */
import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { beforeAll, describe, expect, it } from "vitest"

import { openPushedMessage } from "@pinai/crypto/push-message"
import { base64ToBytes, bytesToBase64 } from "@pinai/domain/lib/bytes"
import { PUSH_MESSAGE_INFO, parsePushedMessage, pushMessageAad } from "@pinai/domain/models/pushed-message"
import type { MlsAdapter } from "@pinai/mls/wasm.adapter"

import { bundleHpke } from "./setup/key-shares"

const fixture = JSON.parse(readFileSync(resolve(process.cwd(), "test/fixtures/push-message-seal.json"), "utf8")) as {
    info: string
    aad: string
    device_id: string
    private_key: string
    public_key: string
    cases: { name: string; plaintext: string; enc: string; ciphertext: string; sealed: string }[]
}

const PRIVATE_KEY = base64ToBytes(fixture.private_key)
const caseNamed = (name: string) => fixture.cases.find((c) => c.name === name)!

let hpke: MlsAdapter

beforeAll(async () => {
    hpke = await bundleHpke()
})

const open = (sealed: string, deviceId = fixture.device_id, hpkePrivateKey = PRIVATE_KEY) =>
    openPushedMessage({ hpke, sealed, deviceId, hpkePrivateKey })

describe("the seal", () => {
    it("is the instance's: its info and the device's aad", () => {
        expect(PUSH_MESSAGE_INFO).toBe(fixture.info)
        expect(pushMessageAad(fixture.device_id)).toBe(fixture.aad)
        expect(pushMessageAad(fixture.device_id.toUpperCase())).toBe(fixture.aad)
    })

    it("opens the instance's message to what it sealed", async () => {
        const sealed = caseNamed("message")

        expect(await open(sealed.sealed)).toEqual(parsePushedMessage(sealed.plaintext))
        expect(await open(sealed.sealed)).toEqual({
            kind: "message",
            message: {
                message_id: "6f1c2b7a-3d4e-4f50-8a61-72b3c4d5e6f7",
                conversation_id: "1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d",
                kind: "group",
                sender_address: "bob_k2m9x@idp.bob.test",
                sender_display_name: "Bob",
                mls_ciphertext: expect.any(String),
                created_at: "2026-12-04T10:00:00Z",
                reply_to_id: "5e0b1a69-2c3d-4e4f-9a50-61a2b3c4d5e6",
                attachments: [
                    { id: "7a8b9c0d-1e2f-4a3b-8c4d-5e6f7a8b9c0d", mime_type: "image/webp", byte_size: 48213, original_filename: "IMG_0042.webp" },
                ],
            },
            senderActorUri: "https://idp.bob.test/users/bob_k2m9x",
            groupName: "Hikers",
        })
    })

    it("opens the instance's ids-only seal", async () => {
        expect(await open(caseNamed("message-ref").sealed)).toEqual({
            kind: "message-ref",
            conversationId: "1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d",
            messageId: "6f1c2b7a-3d4e-4f50-8a61-72b3c4d5e6f7",
        })
    })

    it("is enc then the ciphertext", () => {
        for (const c of fixture.cases) {
            expect(bytesToBase64(Uint8Array.from([...base64ToBytes(c.enc), ...base64ToBytes(c.ciphertext)]))).toBe(c.sealed)
        }
    })

    it("opens on the device it was sealed for only", async () => {
        expect(await open(caseNamed("message").sealed, "0b5c5e3e-8a3f-4b1e-9c56-2f1d7a8e4c11")).toBeNull()
    })

    it("opens under its device's key only", async () => {
        const other = await hpke.generateKeyPair()

        expect(await open(caseNamed("message").sealed, fixture.device_id, other.privateKey)).toBeNull()
    })

    it("is nothing tampered with, cut short or not base64", async () => {
        const bytes = base64ToBytes(caseNamed("message").sealed)
        bytes[bytes.length - 1] ^= 1

        expect(await open(bytesToBase64(bytes))).toBeNull()
        expect(await open(caseNamed("message").sealed.slice(0, 60))).toBeNull()
        expect(await open("not base64 at all!")).toBeNull()
        expect(await open("")).toBeNull()
    })

    it("is nothing when what opens isn't a pushed message", async () => {
        const aad = new TextEncoder().encode(fixture.aad)
        const info = new TextEncoder().encode(fixture.info)
        const publicKey = base64ToBytes(fixture.public_key)
        const sealedText = async (text: string) => {
            const { enc, ciphertext } = await hpke.seal(publicKey, info, aad, new TextEncoder().encode(text))
            return bytesToBase64(Uint8Array.from([...enc, ...ciphertext]))
        }

        expect(await open(await sealedText(caseNamed("message-ref").plaintext))).not.toBeNull()
        expect(await open(await sealedText('{"kind":"reaction"}'))).toBeNull()
        expect(await open(await sealedText("not json"))).toBeNull()
    })
})

describe("what opens, read strictly", () => {
    const message = JSON.parse(caseNamed("message").plaintext) as { message: Record<string, unknown> } & Record<string, unknown>
    const read = (value: unknown) => parsePushedMessage(JSON.stringify(value))

    it("takes a message without a group name, a reply or attachments", () => {
        const dm: Record<string, unknown> = { ...message }
        delete dm.group_name
        const bare = { ...message.message }
        delete bare.reply_to_id
        delete bare.attachments

        expect(read({ ...dm, message: { ...bare, kind: "dm" } })).toMatchObject({
            kind: "message",
            groupName: null,
            message: { kind: "dm", reply_to_id: null, attachments: [] },
        })
    })

    it("takes a sender without a display name", () => {
        expect(read({ ...message, message: { ...message.message, sender_display_name: null } })).toMatchObject({
            message: { sender_display_name: null },
        })
    })

    it.each([
        ["an id that isn't a UUID", { message_id: "../../admin" }],
        ["a kind it doesn't know", { kind: "channel" }],
        ["no ciphertext", { mls_ciphertext: undefined }],
        ["a ciphertext that isn't text", { mls_ciphertext: 42 }],
        ["attachments that aren't a list", { attachments: {} }],
        ["an attachment without its size", { attachments: [{ id: "7a8b9c0d-1e2f-4a3b-8c4d-5e6f7a8b9c0d", mime_type: "image/webp", original_filename: "a" }] }],
        ["a reply that isn't an id", { reply_to_id: 7 }],
    ])("refuses a message with %s", (_, change) => {
        expect(read({ ...message, message: { ...message.message, ...change } })).toBeNull()
    })

    it("refuses a message without its sender's actor, or with a group name that isn't text", () => {
        expect(read({ ...message, sender_actor_uri: undefined })).toBeNull()
        expect(read({ ...message, group_name: 3 })).toBeNull()
    })

    it("refuses ids that aren't UUIDs", () => {
        expect(read({ kind: "message-ref", conversation_id: "1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d", message_id: "x" })).toBeNull()
        expect(read({ kind: "message-ref", message_id: "6f1c2b7a-3d4e-4f50-8a61-72b3c4d5e6f7" })).toBeNull()
    })

    it("refuses anything else", () => {
        expect(parsePushedMessage("null")).toBeNull()
        expect(parsePushedMessage("[]")).toBeNull()
        expect(parsePushedMessage('"message"')).toBeNull()
        expect(parsePushedMessage("{")).toBeNull()
    })
})
