/**
 * A new message pushed to a phone (`identity-provider/specs/push.md § 6`): sealed by the instance for the device's
 * HPKE key, opened by `@pinai/crypto`, read here. Either the message as the socket pushes it, or its ids alone when it
 * was too large for a push.
 */

import type { Attachment } from "./dm"
import type { DmEventPayload } from "./ws"

/** HPKE's `info` for a pushed message, as ASCII bytes. */
export const PUSH_MESSAGE_INFO = "pinai/push-message/v1"
export const PUSH_ENC_BYTES = 32

/** The `aad` a push is sealed under: a copy opens on the device it was sealed for only. */
export function pushMessageAad(deviceId: string): string {
    return `PINAI-PUSH-MESSAGE-v1\n${deviceId.toLowerCase()}`
}

export type PushedMessage =
    | { kind: "message"; message: DmEventPayload; senderActorUri: string; groupName: string | null }
    | { kind: "message-ref"; conversationId: string; messageId: string }

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** The opened JSON, read strictly: anything else is `null`. */
export function parsePushedMessage(text: string): PushedMessage | null {
    let value: unknown
    try {
        value = JSON.parse(text)
    } catch {
        return null
    }
    if (!isRecord(value)) return null
    if (value.kind === "message-ref") {
        if (!isUuid(value.conversation_id) || !isUuid(value.message_id)) return null
        return { kind: "message-ref", conversationId: value.conversation_id, messageId: value.message_id }
    }
    if (value.kind !== "message" || typeof value.sender_actor_uri !== "string") return null
    const groupName = value.group_name ?? null
    if (groupName !== null && typeof groupName !== "string") return null
    const message = dmPayload(value.message)
    return message ? { kind: "message", message, senderActorUri: value.sender_actor_uri, groupName } : null
}

function dmPayload(value: unknown): DmEventPayload | null {
    if (!isRecord(value)) return null
    const { message_id, conversation_id, kind, sender_address, sender_display_name, mls_ciphertext, created_at } = value
    if (!isUuid(message_id) || !isUuid(conversation_id)) return null
    if (kind !== "dm" && kind !== "group") return null
    if (typeof sender_address !== "string" || typeof mls_ciphertext !== "string" || typeof created_at !== "string") return null
    const displayName = sender_display_name ?? null
    if (displayName !== null && typeof displayName !== "string") return null
    const replyTo = value.reply_to_id ?? null
    if (replyTo !== null && !isUuid(replyTo)) return null
    const attachments = value.attachments ?? []
    if (!Array.isArray(attachments) || !attachments.every(isAttachment)) return null
    return {
        message_id,
        conversation_id,
        kind,
        sender_address,
        sender_display_name: displayName,
        mls_ciphertext,
        created_at,
        reply_to_id: replyTo,
        attachments,
    }
}

function isAttachment(value: unknown): value is Attachment {
    return (
        isRecord(value) &&
        isUuid(value.id) &&
        typeof value.mime_type === "string" &&
        typeof value.byte_size === "number" &&
        typeof value.original_filename === "string"
    )
}

function isUuid(value: unknown): value is string {
    return typeof value === "string" && UUID.test(value)
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === "object" && value !== null && !Array.isArray(value)
}
