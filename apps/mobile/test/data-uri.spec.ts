import { describe, expect, it } from "vitest"
import { dataUri, dataUriBytes } from "../src/presentation/_libs/data-uri"

describe("dataUri", () => {
    it("carries every byte, past a chunk too", () => {
        const bytes = Uint8Array.from({ length: 0x2000 * 5 + 17 }, (_, i) => (i * 31) % 256)
        const uri = dataUri(bytes, "image/webp")
        expect(uri.startsWith("data:image/webp;base64,")).toBe(true)
        expect(dataUriBytes(uri)).toEqual(bytes)
        expect(dataUri(new Uint8Array(), "image/png")).toBe("data:image/png;base64,")
    })

    it("takes a peer's type only when it is a plain media type", () => {
        expect(dataUri(new Uint8Array([1]), "image/svg+xml").startsWith("data:image/svg+xml;base64,")).toBe(true)
        expect(dataUri(new Uint8Array([1]), "image/png;charset=x,").startsWith("data:application/octet-stream;base64,")).toBe(true)
        expect(dataUri(new Uint8Array([1]), "").startsWith("data:application/octet-stream;base64,")).toBe(true)
    })

    it("gives the bytes back, whatever the type said", () => {
        const bytes = Uint8Array.from({ length: 300 }, (_, i) => (i * 7) % 256)
        expect(dataUriBytes(dataUri(bytes, "image/png;charset=x,"))).toEqual(bytes)
        expect(dataUriBytes(dataUri(new Uint8Array(), "image/gif"))).toEqual(new Uint8Array())
    })
})
