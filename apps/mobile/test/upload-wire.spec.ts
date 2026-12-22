import { describe, expect, it } from "vitest"
import { uploadAborted, uploadAnswer, uploadParts, uploadUrl } from "../src/adapters/dm/upload-wire"

describe("an attachment's upload", () => {
    it("posts to the instance's attachments", () => {
        expect(uploadUrl("https://idp.test/")).toBe("https://idp.test/api/attachments")
        expect(uploadUrl("http://localhost:8080")).toBe("http://localhost:8080/api/attachments")
    })

    it("sends the id before the file, the file by its uri under the name and type it is given", () => {
        const file = { name: "encrypted", mimeType: "application/octet-stream" }
        expect(uploadParts(file, "file:///cache/attachment-uploads/u.bin", "a-1")).toEqual([
            ["attachment_id", "a-1"],
            ["file", { uri: "file:///cache/attachment-uploads/u.bin", name: "encrypted", type: "application/octet-stream" }],
        ])
        expect(uploadParts(file, "file:///u.bin")).toEqual([["file", { uri: "file:///u.bin", name: "encrypted", type: "application/octet-stream" }]])
    })

    it("answers the first attachment the instance returns", () => {
        const attachment = { id: "a-1", mime_type: "application/octet-stream", byte_size: 16, original_filename: "encrypted" }
        expect(uploadAnswer(201, JSON.stringify({ attachments: [attachment] }))).toEqual(attachment)
        expect(() => uploadAnswer(200, JSON.stringify({ attachments: [] }))).toThrow("Upload returned no attachment")
        expect(() => uploadAnswer(200, "not json")).toThrow("Upload returned no attachment")
    })

    it("fails with the instance's error, else its status", () => {
        expect(() => uploadAnswer(413, JSON.stringify({ error: "attachment_too_large" }))).toThrow("attachment_too_large")
        expect(() => uploadAnswer(500, "<html>")).toThrow("Upload failed: 500")
        expect(() => uploadAnswer(400, JSON.stringify({ error: "" }))).toThrow("Upload failed: 400")
        expect(() => uploadAnswer(400, JSON.stringify({ error: { code: 1 } }))).toThrow("Upload failed: 400")
    })

    it("tells an abort by its name", () => {
        expect(uploadAborted().name).toBe("AbortError")
    })
})
