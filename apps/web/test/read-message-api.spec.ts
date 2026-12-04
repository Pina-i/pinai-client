/**
 * One message read as history reads it (`identity-provider/specs/direct-messages.md § 4`, "One message"): what a phone
 * reads when a push was too large to carry the message.
 */
import { afterEach, describe, expect, it, vi } from "vitest"

import { DmApiAdapter } from "@pinai/api/dm/dm-api.adapter"
import { IdpError } from "@pinai/domain/models/idp-error"

const IDP = "http://localhost:8097/"
const CONVERSATION = "1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d"
const MESSAGE = "6f1c2b7a-3d4e-4f50-8a61-72b3c4d5e6f7"
const ROW = {
    kind: "message",
    id: MESSAGE,
    conversation_id: CONVERSATION,
    sender_actor_uri: "https://moana.social/users/bob",
    sender_display_name: "Bob",
    mls_ciphertext: "AAEC",
    activity_uri: "",
    federation_status: "delivered",
    created_at: "2026-12-04T10:00:00Z",
    edited_at: null,
    reply_to_id: null,
    attachments: [],
}

function answering(status: number, body: unknown) {
    const fetch = vi.fn(
        async (_request: Request) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } }),
    )
    vi.stubGlobal("fetch", fetch)
    return fetch
}

afterEach(() => vi.unstubAllGlobals())

describe("DmApiAdapter.readMessage", () => {
    it("reads the message's row by its conversation and id, with the token", async () => {
        const fetch = answering(200, ROW)

        expect(await new DmApiAdapter().readMessage(IDP, "access-1", CONVERSATION, MESSAGE)).toMatchObject({
            id: MESSAGE,
            conversation_id: CONVERSATION,
            sender_display_name: "Bob",
        })
        const request = fetch.mock.calls[0][0]
        expect(request.method).toBe("GET")
        expect(new URL(request.url).pathname).toBe(`/api/dm/${CONVERSATION}/messages/${MESSAGE}`)
        expect(request.headers.get("Authorization")).toBe("Bearer access-1")
    })

    it("throws the IdP's refusal", async () => {
        answering(404, { error: "not_found", error_description: "Message not found" })

        const refusal = await new DmApiAdapter().readMessage(IDP, "access-1", CONVERSATION, MESSAGE).catch((e: unknown) => e)

        expect(refusal).toBeInstanceOf(IdpError)
        expect(refusal).toMatchObject({ status: 404, code: "not_found" })
    })
})
