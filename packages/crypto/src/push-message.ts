/**
 * A pushed message's seal (`identity-provider/specs/push.md § 6.5`): base64 of `enc` (32 bytes) then the ciphertext,
 * HPKE base mode for the device's HPKE key, `info` `pinai/push-message/v1`, the device's `PINAI-PUSH-MESSAGE-v1` line
 * as `aad`. What it says is the domain's to read.
 */

import { decodeBase64 } from "@pinai/domain/lib/bytes"
import { PUSH_ENC_BYTES, PUSH_MESSAGE_INFO, parsePushedMessage, pushMessageAad, type PushedMessage } from "@pinai/domain/models/pushed-message"
import type { IHpkePort } from "@pinai/domain/ports/hpke.port"

const INFO = new TextEncoder().encode(PUSH_MESSAGE_INFO)
const TAG_BYTES = 16

export async function openPushedMessage(input: {
    hpke: IHpkePort
    sealed: string
    deviceId: string
    hpkePrivateKey: Uint8Array
}): Promise<PushedMessage | null> {
    const bytes = decodeBase64(input.sealed)
    if (!bytes || bytes.length <= PUSH_ENC_BYTES + TAG_BYTES) return null
    const sealed = { enc: bytes.slice(0, PUSH_ENC_BYTES), ciphertext: bytes.slice(PUSH_ENC_BYTES) }
    const aad = new TextEncoder().encode(pushMessageAad(input.deviceId))
    let plaintext: Uint8Array
    try {
        plaintext = await input.hpke.open(input.hpkePrivateKey, sealed, INFO, aad)
    } catch {
        return null
    }
    try {
        return parsePushedMessage(new TextDecoder("utf-8", { fatal: true }).decode(plaintext))
    } catch {
        return null
    } finally {
        plaintext.fill(0)
    }
}
