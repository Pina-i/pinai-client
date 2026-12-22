import { describe, expect, it } from "vitest"

import {
    MAX_ATTACHMENTS_PER_MESSAGE,
    MAX_ATTACHMENT_BYTE_SIZE,
    addToDraft,
    canSend,
    draftToSend,
    refusalLines,
    removeFromDraft,
    retryUpload,
    uploadFailed,
    uploadingCount,
    uploadProgressed,
    uploadReady,
    type AttachmentDraft,
    type DraftFile,
} from "@pinai/domain/models/attachment-draft"
import type { Attachment } from "@pinai/domain/models/dm"
import type { AttachmentBlobKey } from "@pinai/domain/models/e2ee"
import { formatBytes } from "@pinai/domain/models/file"

const file = (name: string, size = 1_000): DraftFile => ({ name, size })

function ids() {
    let n = 0
    return () => `local-${++n}`
}

function row(id: string): Attachment {
    return { id, mime_type: "application/octet-stream", byte_size: 1_016, original_filename: "encrypted" }
}

function key(id: string): AttachmentBlobKey {
    return {
        id,
        key: new Uint8Array(32),
        nonce: new Uint8Array(12),
        original_filename: `${id}.png`,
        mime_type: "image/png",
        byte_size: 1_000,
    }
}

function drafted(...names: string[]): AttachmentDraft {
    return addToDraft(
        [],
        names.map((name) => file(name)),
        ids()
    ).draft
}

describe("addToDraft", () => {
    it("adds each file uploading from 0, in order, under its own id", () => {
        const { draft, added, refused } = addToDraft([], [file("a.png"), file("b.pdf")], ids())

        expect(draft.map((a) => [a.localId, a.file.name, a.stage])).toEqual([
            ["local-1", "a.png", { kind: "uploading", progress: 0 }],
            ["local-2", "b.pdf", { kind: "uploading", progress: 0 }],
        ])
        expect(added).toEqual(draft)
        expect(refused).toEqual([])
    })

    it("takes as many as the message has room for and refuses the rest", () => {
        const three = drafted("1", "2", "3")
        const files = [file("4"), file("5"), file("6"), file("7")]

        const { draft, added, refused } = addToDraft(three, files, () => "new")

        expect(MAX_ATTACHMENTS_PER_MESSAGE).toBe(5)
        expect(draft).toHaveLength(5)
        expect(added.map((a) => a.file.name)).toEqual(["4", "5"])
        expect(refused).toEqual([
            { file: files[2], reason: "too-many" },
            { file: files[3], reason: "too-many" },
        ])
    })

    it("refuses every file once the message holds five, the draft unchanged", () => {
        const full = drafted("1", "2", "3", "4", "5")

        const { draft, added, refused } = addToDraft(full, [file("6")], () => "new")

        expect(draft).toBe(full)
        expect(added).toEqual([])
        expect(refused.map((r) => r.reason)).toEqual(["too-many"])
    })
})

describe("the instance's size limit", () => {
    it("refuses a file whose sealed bytes would pass 50 MiB, before anything is read", () => {
        const fits = file("fits.bin", MAX_ATTACHMENT_BYTE_SIZE - 16)
        const over = file("over.bin", MAX_ATTACHMENT_BYTE_SIZE - 15)

        const { added, refused } = addToDraft([], [fits, over], ids())

        expect(MAX_ATTACHMENT_BYTE_SIZE).toBe(50 * 1024 * 1024)
        expect(added.map((a) => a.file)).toEqual([fits])
        expect(refused).toEqual([{ file: over, reason: "too-large" }])
    })

    it("leaves a refused file's slot to the next one", () => {
        const four = drafted("1", "2", "3", "4")
        const big = file("big.mov", MAX_ATTACHMENT_BYTE_SIZE)

        const { added, refused } = addToDraft(four, [big, file("5"), file("6")], () => "new")

        expect(added.map((a) => a.file.name)).toEqual(["5"])
        expect(refused.map((r) => [r.file.name, r.reason])).toEqual([
            ["big.mov", "too-large"],
            ["6", "too-many"],
        ])
    })
})

describe("an upload's stages", () => {
    it("progresses while it uploads, clamped to 0..1", () => {
        const draft = drafted("a")

        expect(uploadProgressed(draft, "local-1", 0.4)[0].stage).toEqual({ kind: "uploading", progress: 0.4 })
        expect(uploadProgressed(draft, "local-1", 3)[0].stage).toEqual({ kind: "uploading", progress: 1 })
        expect(uploadProgressed(draft, "local-1", Number.NaN)).toBe(draft)
    })

    it("becomes ready with the IdP's row and its key, or failed with a reason", () => {
        const draft = drafted("a", "b")

        const ready = uploadReady(draft, "local-1", row("att-1"), key("att-1"))
        const failed = uploadFailed(ready, "local-2", "Network error during upload")

        expect(failed[0].stage).toEqual({ kind: "ready", attachment: row("att-1"), key: key("att-1") })
        expect(failed[1].stage).toEqual({ kind: "failed", reason: "Network error during upload" })
    })

    it("leaves a settled upload alone: no progress, no second outcome", () => {
        const ready = uploadReady(drafted("a"), "local-1", row("att-1"), key("att-1"))

        expect(uploadProgressed(ready, "local-1", 0.5)).toBe(ready)
        expect(uploadFailed(ready, "local-1", "late")).toBe(ready)
    })

    it("retries only a failed one, back to uploading from 0", () => {
        const failed = uploadFailed(drafted("a"), "local-1", "boom")
        const ready = uploadReady(drafted("a"), "local-1", row("att-1"), key("att-1"))

        expect(retryUpload(failed, "local-1")[0].stage).toEqual({ kind: "uploading", progress: 0 })
        expect(retryUpload(ready, "local-1")).toBe(ready)
    })

    it("changes nothing for an id the draft doesn't hold", () => {
        const draft = drafted("a")

        expect(uploadProgressed(draft, "gone", 0.5)).toBe(draft)
        expect(uploadReady(draft, "gone", row("x"), key("x"))).toBe(draft)
        expect(removeFromDraft(draft, "gone")).toBe(draft)
    })

    it("removes one, the others kept in order", () => {
        expect(removeFromDraft(drafted("a", "b", "c"), "local-2").map((a) => a.file.name)).toEqual(["a", "c"])
    })
})

describe("canSend", () => {
    it("takes some text, or an attachment ready on its own", () => {
        const ready = uploadReady(drafted("a"), "local-1", row("att-1"), key("att-1"))

        expect(canSend([], "  hello ")).toBe(true)
        expect(canSend([], "   ")).toBe(false)
        expect(canSend(ready, "")).toBe(true)
    })

    it("waits while any upload runs, text or not", () => {
        const one = uploadReady(drafted("a", "b"), "local-1", row("att-1"), key("att-1"))

        expect(uploadingCount(one)).toBe(1)
        expect(canSend(one, "hello")).toBe(false)
    })

    it("doesn't count a failed upload as something to send", () => {
        const failed = uploadFailed(drafted("a"), "local-1", "boom")

        expect(canSend(failed, "")).toBe(false)
    })

    it("holds while a failed upload is in the draft, until it is retried or removed", () => {
        let draft = drafted("a", "b")
        draft = uploadReady(draft, "local-1", row("att-1"), key("att-1"))
        draft = uploadFailed(draft, "local-2", "boom")

        expect(canSend(draft, "hello")).toBe(false)
        expect(canSend(removeFromDraft(draft, "local-2"), "hello")).toBe(true)
    })
})

describe("draftToSend", () => {
    it("carries the ready attachments' ids and keys, aligned, in the draft's order", () => {
        let draft = drafted("a", "b", "c")
        draft = uploadReady(draft, "local-3", row("att-3"), key("att-3"))
        draft = uploadFailed(draft, "local-2", "boom")
        draft = uploadReady(draft, "local-1", row("att-1"), key("att-1"))

        const { attachmentIds, attachmentKeys } = draftToSend(draft)

        expect(attachmentIds).toEqual(["att-1", "att-3"])
        expect(attachmentKeys.map((k) => k.id)).toEqual(attachmentIds)
    })
})

describe("refusalLines", () => {
    it("names each file too large, then says the room once", () => {
        const draft = drafted("a", "b", "c", "d")
        const outcome = addToDraft(draft, [file("big.mov", MAX_ATTACHMENT_BYTE_SIZE), file("e"), file("f")], ids())

        expect(refusalLines(outcome)).toEqual(["big.mov is larger than 50 MB.", "Only the first 1 file(s) were added."])
    })

    it("says the limit when nothing could be added", () => {
        const outcome = addToDraft(drafted("a", "b", "c", "d", "e"), [file("f")], ids())

        expect(refusalLines(outcome)).toEqual([`Up to ${MAX_ATTACHMENTS_PER_MESSAGE} attachments per message.`])
    })

    it("says nothing when everything was added", () => {
        expect(refusalLines(addToDraft([], [file("a")], ids()))).toEqual([])
    })
})

describe("formatBytes", () => {
    it("words a size as the strip shows it", () => {
        expect([620, 4_300, 620 * 1024, 2.1 * 1024 * 1024, 50 * 1024 * 1024].map(formatBytes)).toEqual([
            "620 B",
            "4.2 KB",
            "620 KB",
            "2.1 MB",
            "50 MB",
        ])
    })
})
