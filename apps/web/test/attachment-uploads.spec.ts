import { describe, expect, it, vi } from "vitest"

import { MAX_ATTACHMENT_BYTE_SIZE, canSend, draftToSend, type DraftFile } from "@pinai/domain/models/attachment-draft"
import type { Attachment } from "@pinai/domain/models/dm"
import type { LocalFile } from "@pinai/domain/models/file"
import type { UploadProgress } from "@pinai/domain/ports/dm.port"
import { AttachmentUploads, type UploadSession } from "@pinai/domain/usecases/dm/attachment-uploads.usecase"

const file = (name: string, size = 1_000): DraftFile => ({ name, size })

/** One upload the fake transport holds until the spec settles it. */
interface HeldUpload {
    accessToken: string
    attachmentId: string | undefined
    onProgress: UploadProgress | undefined
    signal: AbortSignal | undefined
    resolve: () => void
    reject: (error: unknown) => void
}

function flush() {
    return new Promise((resolve) => setTimeout(resolve, 0))
}

function rig() {
    let session: UploadSession | null = { idpUrl: "https://idp.test", accessToken: "token-1" }
    const held: HeldUpload[] = []
    let n = 0
    const dm = {
        uploadAttachment: vi.fn(
            (_idp: string, accessToken: string, _file: LocalFile, onProgress?: UploadProgress, signal?: AbortSignal, attachmentId?: string) =>
                new Promise<Attachment>((resolve, reject) => {
                    signal?.addEventListener("abort", () => reject(new DOMException("Upload aborted", "AbortError")))
                    held.push({
                        accessToken,
                        attachmentId,
                        onProgress,
                        signal,
                        resolve: () =>
                            resolve({ id: attachmentId!, mime_type: "application/octet-stream", byte_size: 1, original_filename: "encrypted" }),
                        reject,
                    })
                })
        ),
    }
    const attachmentCrypto = {
        encryptForUpload: vi.fn(async (local: LocalFile) => {
            const id = `att-${++n}`
            return {
                ciphertext: local.bytes,
                key: {
                    id,
                    key: new Uint8Array(32),
                    nonce: new Uint8Array(12),
                    original_filename: local.name,
                    mime_type: local.mimeType,
                    byte_size: local.bytes.length,
                },
            }
        }),
        decryptDownloaded: vi.fn(),
    }
    const imageProbe = { probe: vi.fn(async () => ({ width: 640, height: 480, blurhash: null })) }
    const failed = vi.fn()
    let localIds = 0
    const uploads = new AttachmentUploads<DraftFile>({
        dm,
        attachmentCrypto,
        imageProbe,
        session: () => session,
        read: async (f) => ({ name: f.name, mimeType: "image/png", bytes: new Uint8Array(f.size) }),
        newId: () => `local-${++localIds}`,
        failed,
    })
    return {
        uploads,
        dm,
        held,
        failed,
        imageProbe,
        signOut: () => (session = null),
        renew: (accessToken: string) => (session = { idpUrl: "https://idp.test", accessToken }),
        stages: () => uploads.snapshot().map((a) => a.stage.kind),
    }
}

describe("AttachmentUploads", () => {
    it("uploads each file as it is added, on its own, and reports its progress", async () => {
        const r = rig()
        const seen = vi.fn()
        r.uploads.subscribe(seen)

        r.uploads.add([file("a.png"), file("b.png")])
        await flush()

        expect(r.held).toHaveLength(2)
        r.held[1].onProgress?.(50, 200)
        expect(r.uploads.snapshot()[1].stage).toEqual({ kind: "uploading", progress: 0.25 })
        expect(r.uploads.snapshot()[0].stage).toEqual({ kind: "uploading", progress: 0 })

        r.held[1].resolve()
        await flush()

        expect(r.stages()).toEqual(["uploading", "ready"])
        expect(seen).toHaveBeenCalled()
        expect(canSend(r.uploads.snapshot(), "")).toBe(false)
    })

    it("hands the send the ready ones' ids and keys, the image probe's size in the key", async () => {
        const r = rig()
        r.uploads.add([file("a.png")])
        await flush()
        r.held[0].resolve()
        await flush()

        const { attachmentIds, attachmentKeys } = draftToSend(r.uploads.snapshot())

        expect(attachmentIds).toEqual(["att-1"])
        expect(r.held[0].attachmentId).toBe("att-1")
        expect(attachmentKeys[0]).toMatchObject({ id: "att-1", width: 640, height: 480 })
        expect(canSend(r.uploads.snapshot(), "")).toBe(true)
    })

    it("reads the token as each upload starts", async () => {
        const r = rig()
        r.uploads.add([file("a.png")])
        await flush()
        r.renew("token-2")
        r.uploads.add([file("b.png")])
        await flush()

        expect(r.held.map((h) => h.accessToken)).toEqual(["token-1", "token-2"])
    })

    it("adds nothing signed out", () => {
        const r = rig()
        r.signOut()

        expect(r.uploads.add([file("a.png")])).toBe("signed-out")
        expect(r.uploads.snapshot()).toEqual([])
    })

    it("refuses past five, saying which, and starts only those it took", async () => {
        const r = rig()
        r.uploads.add([file("1"), file("2"), file("3"), file("4")])

        const outcome = r.uploads.add([file("5"), file("6")])
        await flush()

        expect(outcome).not.toBe("signed-out")
        if (outcome === "signed-out") return
        expect(outcome.added.map((a) => a.file.name)).toEqual(["5"])
        expect(outcome.refused).toEqual([{ file: { name: "6", size: 1_000 }, reason: "too-many" }])
        expect(r.held).toHaveLength(5)
    })

    it("starts nothing for a file over the instance's limit", async () => {
        const r = rig()

        const outcome = r.uploads.add([file("film.mov", MAX_ATTACHMENT_BYTE_SIZE + 1)])
        await flush()

        expect(outcome).toEqual({ added: [], refused: [{ file: { name: "film.mov", size: MAX_ATTACHMENT_BYTE_SIZE + 1 }, reason: "too-large" }] })
        expect(r.uploads.snapshot()).toEqual([])
        expect(r.dm.uploadAttachment).not.toHaveBeenCalled()
    })

    it("cancels an upload under way silently, and takes a finished one off", async () => {
        const r = rig()
        r.uploads.add([file("a.png"), file("b.png")])
        await flush()
        r.held[1].resolve()
        await flush()

        r.uploads.cancel("local-1")
        r.uploads.cancel("local-2")
        await flush()

        expect(r.held[0].signal?.aborted).toBe(true)
        expect(r.uploads.snapshot()).toEqual([])
        expect(r.failed).not.toHaveBeenCalled()
    })

    it("marks a failure with its reason, tells it, and retries it", async () => {
        const r = rig()
        r.uploads.add([file("a.png")])
        await flush()

        r.held[0].reject(new Error("Network error during upload"))
        await flush()

        expect(r.uploads.snapshot()[0].stage).toEqual({ kind: "failed", reason: "Network error during upload" })
        expect(r.failed).toHaveBeenCalledWith({ name: "a.png", size: 1_000 }, "Network error during upload")

        r.uploads.retry("local-1")
        expect(r.stages()).toEqual(["uploading"])
        await flush()
        r.held[1].resolve()
        await flush()

        expect(r.stages()).toEqual(["ready"])
    })

    it("fails an upload whose session ended before it started", async () => {
        const r = rig()
        r.uploads.add([file("a.png")])
        r.signOut()
        await flush()

        expect(r.uploads.snapshot()[0].stage).toEqual({ kind: "failed", reason: "Not signed in." })
        expect(r.dm.uploadAttachment).not.toHaveBeenCalled()
    })

    it("clears after a send, aborting what still uploads", async () => {
        const r = rig()
        r.uploads.add([file("a.png")])
        await flush()

        r.uploads.clear()
        await flush()

        expect(r.held[0].signal?.aborted).toBe(true)
        expect(r.uploads.snapshot()).toEqual([])
        expect(r.failed).not.toHaveBeenCalled()
    })

    it("keeps the same snapshot until something changes", async () => {
        const r = rig()
        const before = r.uploads.snapshot()
        r.uploads.cancel("nothing")
        r.uploads.retry("nothing")

        expect(r.uploads.snapshot()).toBe(before)
    })
})
