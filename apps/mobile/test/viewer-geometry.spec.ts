import { describe, expect, it } from "vitest"
import {
    clampOffset,
    clampZoom,
    containSize,
    dismissProgress,
    doubleTapZoom,
    isVisibleFrame,
    MAX_SCALE,
    originZoom,
    pageAfterSwipe,
    pagerDrag,
    shouldDismiss,
    UNZOOMED,
    zoomAround,
} from "../src/presentation/organisms/image-viewer/viewer-geometry"

const phone = { width: 400, height: 800 }

describe("containSize", () => {
    it("fits a wide image to the width and a tall one to the height", () => {
        expect(containSize({ width: 2000, height: 1000 }, phone)).toEqual({ width: 400, height: 200 })
        expect(containSize({ width: 1000, height: 4000 }, phone)).toEqual({ width: 200, height: 800 })
    })

    it("enlarges a small image to fit, as the timeline does", () => {
        expect(containSize({ width: 100, height: 100 }, phone)).toEqual({ width: 400, height: 400 })
    })

    it("takes the whole box for a size it can't read", () => {
        expect(containSize({ width: 0, height: 10 }, phone)).toEqual(phone)
    })
})

describe("clamping", () => {
    it("keeps an image that fits centred", () => {
        expect(clampOffset(50, 1, 400, 400)).toBe(0)
        expect(clampOffset(-50, 1.5, 200, 400)).toBe(0)
    })

    it("lets a zoomed image move until its edge meets the viewport's", () => {
        // 400 wide at 2× is 800: 200 on either side.
        expect(clampOffset(150, 2, 400, 400)).toBe(150)
        expect(clampOffset(300, 2, 400, 400)).toBe(200)
        expect(clampOffset(-300, 2, 400, 400)).toBe(-200)
    })

    it("holds the scale between 1 and the maximum", () => {
        const content = { width: 400, height: 200 }
        expect(clampZoom({ scale: 0.5, x: 10, y: 10 }, content, phone)).toEqual({ scale: 1, x: 0, y: 0 })
        expect(clampZoom({ scale: 9, x: 0, y: 0 }, content, phone).scale).toBe(MAX_SCALE)
    })

    it("lets a wide image move up and down only once it is taller than the viewport", () => {
        const content = { width: 400, height: 200 }
        expect(clampZoom({ scale: 3, x: 0, y: 100 }, content, phone).y).toBe(0)
        expect(clampZoom({ scale: 4.5, x: 0, y: 100 }, content, phone).y).toBe(0)
        const taller = { width: 400, height: 400 }
        expect(clampZoom({ scale: 3, x: 0, y: 500 }, taller, phone).y).toBe(200)
    })
})

describe("zoomAround", () => {
    it("keeps the point under the fingers where it was", () => {
        const zoomed = zoomAround(UNZOOMED, 2, { x: 100, y: 50 }, { x: 100, y: 50 })
        expect(zoomed).toEqual({ scale: 2, x: -100, y: -50 })
        expect(2 * 100 + zoomed.x).toBe(100)
    })

    it("follows the fingers as they move", () => {
        const zoomed = zoomAround({ scale: 2, x: 0, y: 0 }, 2, { x: 10, y: 10 }, { x: 40, y: -20 })
        expect(zoomed).toEqual({ scale: 2, x: 30, y: -30 })
    })
})

describe("doubleTapZoom", () => {
    const content = { width: 400, height: 800 }

    it("zooms in on the tapped point", () => {
        const zoomed = doubleTapZoom(UNZOOMED, { x: 100, y: -200 }, content, phone)
        expect(zoomed.scale).toBe(2.5)
        expect(zoomed.x).toBeCloseTo(-150)
        expect(zoomed.y).toBeCloseTo(300)
    })

    it("keeps the image's edge at the viewport's on a tap near it", () => {
        const zoomed = doubleTapZoom(UNZOOMED, { x: 200, y: 0 }, content, phone)
        // 400 × 2.5 = 1000: 300 on either side at most.
        expect(zoomed.x).toBe(-300)
    })

    it("goes back to the whole image when zoomed", () => {
        expect(doubleTapZoom({ scale: 3, x: 40, y: 40 }, { x: 0, y: 0 }, content, phone)).toEqual(UNZOOMED)
    })
})

describe("dismissing", () => {
    it("fades with the distance, all the way at 40 % of the height", () => {
        expect(dismissProgress(0, 0, phone)).toBe(0)
        expect(dismissProgress(0, 160, phone)).toBe(0.5)
        expect(dismissProgress(0, -1000, phone)).toBe(1)
    })

    it("closes past the threshold, up or down", () => {
        expect(shouldDismiss(130, 0, phone)).toBe(true)
        expect(shouldDismiss(-130, 0, phone)).toBe(true)
        expect(shouldDismiss(100, 0, phone)).toBe(false)
    })

    it("closes on a flick in the image's direction only", () => {
        expect(shouldDismiss(40, 1500, phone)).toBe(true)
        expect(shouldDismiss(40, -1500, phone)).toBe(false)
        expect(shouldDismiss(10, 1500, phone)).toBe(false)
    })
})

describe("paging", () => {
    it("moves on past a third of the width, or on a flick", () => {
        expect(pageAfterSwipe(0, 3, -150, 0, 400)).toBe(1)
        expect(pageAfterSwipe(1, 3, 150, 0, 400)).toBe(0)
        expect(pageAfterSwipe(1, 3, -40, -900, 400)).toBe(2)
        expect(pageAfterSwipe(1, 3, -100, 0, 400)).toBe(1)
    })

    it("never goes past either end", () => {
        expect(pageAfterSwipe(0, 3, 300, 900, 400)).toBe(0)
        expect(pageAfterSwipe(2, 3, -300, -900, 400)).toBe(2)
    })

    it("resists a drag past either end", () => {
        expect(pagerDrag(0, 3, 90)).toBe(30)
        expect(pagerDrag(2, 3, -90)).toBe(-30)
        expect(pagerDrag(1, 3, 90)).toBe(90)
    })
})

describe("the place an image grows from", () => {
    it("lays the whole image over its place in the conversation", () => {
        const content = { width: 400, height: 300 }
        const origin = { x: 60, y: 500, width: 200, height: 150 }
        expect(originZoom(origin, content, phone)).toEqual({ scale: 0.5, x: -40, y: 175 })
    })

    it("covers a place of other proportions", () => {
        const origin = { x: 0, y: 0, width: 240, height: 180 }
        expect(originZoom(origin, { width: 400, height: 400 }, phone).scale).toBe(0.6)
    })

    it("is used only when measured and on screen", () => {
        expect(isVisibleFrame(null, phone)).toBe(false)
        expect(isVisibleFrame({ x: 0, y: 0, width: 0, height: 0 }, phone)).toBe(false)
        expect(isVisibleFrame({ x: 10, y: 900, width: 100, height: 100 }, phone)).toBe(false)
        expect(isVisibleFrame({ x: 10, y: 750, width: 100, height: 100 }, phone)).toBe(true)
    })
})
