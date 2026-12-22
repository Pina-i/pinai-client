import { imagePreviewOf, MAX_IMAGE_SIDE } from "@pinai/domain/models/image-preview"
import { describe, expect, it } from "vitest"
import {
    blurhashComponents,
    fitWithin,
    isInside,
    jpegName,
    keepsOriginal,
    photoName,
    previewOf,
    reductionBox,
    typeOf,
} from "../src/adapters/media/picked"

describe("a photo's reduction", () => {
    it("brings the longest side to 2048 px, the ratio kept", () => {
        expect(fitWithin(4032, 3024)).toEqual({ width: 2048, height: 1536 })
        expect(fitWithin(3024, 4032)).toEqual({ width: 1536, height: 2048 })
        expect(fitWithin(8000, 1000)).toEqual({ width: 2048, height: 256 })
    })

    it("never enlarges a photo already within it", () => {
        expect(fitWithin(1280, 960)).toEqual({ width: 1280, height: 960 })
        expect(fitWithin(2048, 2048)).toEqual({ width: 2048, height: 2048 })
    })

    it("keeps whole pixels, a sliver at least one", () => {
        expect(fitWithin(4001, 3001)).toEqual({ width: 2048, height: 1536 })
        expect(fitWithin(100_000, 10)).toEqual({ width: 2048, height: 1 })
    })

    it("decodes into the reduced size, or the 2048 px square when the picker gave none", () => {
        expect(reductionBox(4032, 3024)).toEqual({ maxWidth: 2048, maxHeight: 1536 })
        expect(reductionBox(800, 600)).toEqual({ maxWidth: 800, maxHeight: 600 })
        expect(reductionBox()).toEqual({ maxWidth: 2048, maxHeight: 2048 })
        expect(reductionBox(0, 0)).toEqual({ maxWidth: 2048, maxHeight: 2048 })
    })

    it("keeps a GIF as it is, its animation with it", () => {
        expect(keepsOriginal("image/gif")).toBe(true)
        expect(keepsOriginal("image/jpeg")).toBe(false)
        expect(keepsOriginal("image/heic")).toBe(false)
    })

    it("names the JPEG after the photo", () => {
        expect(jpegName("PXL_20261222_101500.heic")).toBe("PXL_20261222_101500.jpg")
        expect(jpegName("IMG.JPEG")).toBe("IMG.jpg")
        expect(jpegName("holiday.v2.png")).toBe("holiday.v2.jpg")
        expect(jpegName("scan")).toBe("scan.jpg")
        expect(jpegName(".png")).toBe("photo.jpg")
    })

    it("names a photo the camera took by when, on the phone's clock", () => {
        expect(photoName(new Date(2026, 11, 2, 9, 5, 7))).toBe("photo-20261202-090507.jpg")
    })
})

describe("a preview", () => {
    it("has more blurhash components along the longer side, as the web's", () => {
        expect(blurhashComponents(2048, 1536)).toEqual([4, 3])
        expect(blurhashComponents(1536, 2048)).toEqual([3, 4])
        expect(blurhashComponents(500, 500)).toEqual([4, 3])
    })

    it("is only what receivers accept", () => {
        const key = (preview: object | null) => ({
            id: "a",
            key: new Uint8Array(),
            nonce: new Uint8Array(),
            original_filename: "x",
            mime_type: "image/jpeg",
            byte_size: 1,
            ...preview,
        })
        const kept = previewOf(2048, 1536, null)
        expect(kept).toEqual({ width: 2048, height: 1536, blurhash: null })
        expect(imagePreviewOf(key(kept))).toEqual(kept)
        expect(previewOf(0, 10, null)).toBeNull()
        expect(previewOf(10.5, 10, null)).toBeNull()
        expect(previewOf(MAX_IMAGE_SIDE + 1, 10, null)).toBeNull()
    })
})

describe("a picked file's type", () => {
    it("is the picker's, else the name's for an image, else unknown", () => {
        expect(typeOf("report.pdf", "application/pdf")).toBe("application/pdf")
        expect(typeOf("cat.PNG")).toBe("image/png")
        expect(typeOf("cat.heic", null)).toBe("image/heic")
        expect(typeOf("notes.xyz")).toBe("application/octet-stream")
        expect(typeOf("README")).toBe("application/octet-stream")
    })
})

describe("what may be deleted", () => {
    const cache = "file:///data/user/0/io.github.pina_i.mobile/cache/"

    it("is inside the app's cache only", () => {
        expect(isInside(`${cache}ImagePicker/a.jpg`, cache)).toBe(true)
        expect(isInside(`${cache}DocumentPicker/x/report.pdf`, cache.slice(0, -1))).toBe(true)
        expect(isInside("file:///storage/emulated/0/DCIM/a.jpg", cache)).toBe(false)
        expect(isInside(`${cache}../files/SQLite/db`, cache)).toBe(false)
        expect(isInside("file:///data/user/0/io.github.pina_i.mobile/cache-other/a", cache)).toBe(false)
    })
})
