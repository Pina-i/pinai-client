import { describe, expect, it } from "vitest"
import { exportName, saveNotice, shareNotice } from "../src/presentation/organisms/image-viewer/viewer-export"

const AT = new Date(2026, 11, 22, 9, 5, 7)

function named(original_filename: string, mime_type = "image/jpeg"): string {
    return exportName({ original_filename, mime_type }, AT)
}

describe("exportName", () => {
    it("keeps the sender's name when its extension is the type's", () => {
        expect(named("holiday.jpg")).toBe("holiday.jpg")
        expect(named("IMG_0042.JPEG")).toBe("IMG_0042.JPEG")
        expect(named("cat.png", "image/png")).toBe("cat.png")
        expect(named("party.gif", "image/gif")).toBe("party.gif")
    })

    it("names an image without a real name by when it leaves, the type's extension", () => {
        expect(named("")).toBe("image-20261222-090507.jpg")
        expect(named("encrypted", "image/png")).toBe("image-20261222-090507.png")
        expect(named("   ", "image/webp")).toBe("image-20261222-090507.webp")
        expect(named(".png", "image/heic")).toBe("image-20261222-090507.heic")
        expect(named("..", "image/gif")).toBe("image-20261222-090507.gif")
        expect(named("", "image/avif")).toBe("image-20261222-090507.jpg")
    })

    it("strips path separators, control characters and leading dots", () => {
        expect(named("../../secret/cat.jpg")).toBe("secretcat.jpg")
        expect(named(".hidden.png", "image/png")).toBe("hidden.png")
        expect(named("a\\b\u0000c.jpg")).toBe("abc.jpg")
        expect(named("//", "image/png")).toBe("image-20261222-090507.png")
    })

    it("gives the name the type's extension: another image type's replaced, anything else kept", () => {
        expect(named("cat.png")).toBe("cat.jpg")
        expect(named("cat.heif", "image/heic")).toBe("cat.heic")
        expect(named("cat", "image/webp")).toBe("cat.webp")
        expect(named("cat.", "image/png")).toBe("cat.png")
        expect(named("report.final", "image/png")).toBe("report.final.png")
        expect(named("cat.png", "IMAGE/PNG")).toBe("cat.png")
    })

    it("keeps a name of a type it doesn't know, giving one without an extension .jpg", () => {
        expect(named("scan.avif", "image/avif")).toBe("scan.avif")
        expect(named("scan", "image/avif")).toBe("scan.jpg")
    })
})

describe("saveNotice", () => {
    it("says a save went through for a moment", () => {
        expect(saveNotice({ kind: "saved" })).toEqual({ text: "Saved to your gallery", fleeting: true, settings: false })
    })

    it("offers the settings once Android won't ask again", () => {
        expect(saveNotice({ kind: "refused", canAskAgain: true })).toEqual({
            text: "Pīna'i can't save to your gallery.",
            fleeting: false,
            settings: false,
        })
        expect(saveNotice({ kind: "refused", canAskAgain: false }).settings).toBe(true)
    })

    it("says a save failed", () => {
        expect(saveNotice({ kind: "failed" })).toEqual({ text: "Couldn't save the image.", fleeting: false, settings: false })
    })
})

describe("shareNotice", () => {
    it("says nothing once shared, a sheet closed without an app included", () => {
        expect(shareNotice({ kind: "shared" })).toBeNull()
    })

    it("says a share failed", () => {
        expect(shareNotice({ kind: "failed" })).toEqual({ text: "Couldn't share the image.", fleeting: false, settings: false })
    })
})
