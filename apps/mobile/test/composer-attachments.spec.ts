import { addToDraft, MAX_ATTACHMENTS_PER_MESSAGE } from "@pinai/domain/models/attachment-draft"
import { describe, expect, it } from "vitest"
import {
    attachSources,
    noticeLines,
    offersSettings,
    roomLeft,
    SEED_MAX_BYTES,
    tileLabel,
    tileState,
    tileStatusText,
    worthSeeding,
} from "../src/presentation/pages/conversation/composer-attachments"

const photo = { name: "beach.jpg", size: 3_000_000, kind: "photo" as const }
const file = { name: "plan.pdf", size: 2.1 * 1024 * 1024, kind: "file" as const }

describe("the attach sheet", () => {
    it("offers each source with the room left", () => {
        const rows = attachSources(3)
        expect(rows.map((r) => [r.source, r.enabled])).toEqual([
            ["photos", true],
            ["camera", true],
            ["file", true],
        ])
        expect(rows[0].detail).toBe("Up to 3 photos")
        expect(attachSources(1)[0].detail).toBe("One photo")
        expect(rows[2].detail).toBe("Any file up to 50 MB, sent as it is")
    })

    it("says there is no room on every row once the message is full, opening nothing", () => {
        for (const row of attachSources(0)) {
            expect(row.enabled).toBe(false)
            expect(row.detail).toBe(`No room: ${MAX_ATTACHMENTS_PER_MESSAGE} attachments at most`)
        }
    })

    it("counts the room the draft leaves", () => {
        let n = 0
        const newId = () => `l${++n}`
        expect(roomLeft([])).toBe(5)
        expect(roomLeft(addToDraft([], [photo, file], newId).draft)).toBe(3)
    })
})

describe("a tile", () => {
    it("waits without a measure until the upload's first progress", () => {
        expect(tileState({ kind: "uploading", progress: 0 })).toEqual({ kind: "preparing" })
        expect(tileState({ kind: "uploading", progress: 0.424 })).toEqual({ kind: "uploading", percent: 42 })
        expect(tileStatusText({ kind: "preparing" })).toBe("Preparing…")
        expect(tileStatusText({ kind: "uploading", percent: 42 })).toBe("42 %")
        expect(tileStatusText({ kind: "ready" })).toBeNull()
    })

    it("is heard by its name, a file's size, and how its upload goes", () => {
        expect(tileLabel(photo, { kind: "ready" })).toBe("beach.jpg")
        expect(tileLabel(photo, { kind: "preparing" })).toBe("beach.jpg, preparing")
        expect(tileLabel(file, { kind: "uploading", percent: 42 })).toBe("plan.pdf, 2.1 MB, uploading, 42 percent")
        expect(tileLabel(file, tileState({ kind: "failed", reason: "boom" }))).toBe("plan.pdf, 2.1 MB, couldn't be uploaded")
    })
})

describe("the strip's notice", () => {
    it("says the camera refused, and offers the settings only once Android stopped asking", () => {
        expect(noticeLines({ kind: "camera-off", canAskAgain: true })).toEqual(["Pīna'i wasn't allowed to use the camera."])
        expect(offersSettings({ kind: "camera-off", canAskAgain: true })).toBe(false)
        expect(offersSettings({ kind: "camera-off", canAskAgain: false })).toBe(true)
        expect(offersSettings({ kind: "lines", lines: ["x"] })).toBe(false)
    })

    it("names the picker that didn't open", () => {
        expect(noticeLines({ kind: "picker-failed", source: "file" })).toEqual(["Couldn't open your files."])
    })
})

describe("a sent attachment shown at once", () => {
    it("keeps only a photo's plaintext, and only one small enough", () => {
        const jpeg = (size: number) => ({ mimeType: "image/jpeg", bytes: new Uint8Array(size) })
        expect(worthSeeding("photo", jpeg(1_500_000))).toBe(true)
        expect(worthSeeding("photo", jpeg(SEED_MAX_BYTES + 1))).toBe(false)
        expect(worthSeeding("file", jpeg(1_500_000))).toBe(false)
        expect(worthSeeding("photo", { mimeType: "application/octet-stream", bytes: new Uint8Array(10) })).toBe(false)
    })
})
