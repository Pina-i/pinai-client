// Worklets: the viewer's gestures call these on the UI thread, the specs in node.

export interface Size {
    width: number
    height: number
}

/** A rectangle in the window's coordinates, as `measureInWindow` gives it. */
export interface Frame extends Size {
    x: number
    y: number
}

/** A zoomed image: its scale, then its offset from the viewport's centre. */
export interface Zoom {
    scale: number
    x: number
    y: number
}

export const MAX_SCALE = 4
export const DOUBLE_TAP_SCALE = 2.5
export const UNZOOMED: Zoom = { scale: 1, x: 0, y: 0 }

/** The size an image takes, whole, in a box: as large as it fits, its proportions kept. */
export function containSize(natural: Size, box: Size): Size {
    "worklet"
    if (natural.width <= 0 || natural.height <= 0) return box
    const ratio = Math.min(box.width / natural.width, box.height / natural.height)
    return { width: natural.width * ratio, height: natural.height * ratio }
}

export function isZoomed(scale: number): boolean {
    "worklet"
    return scale > 1.01
}

/** An offset along one axis kept so the zoomed image's edge never comes inside the viewport. */
export function clampOffset(offset: number, scale: number, content: number, viewport: number): number {
    "worklet"
    const room = Math.max(0, (content * scale - viewport) / 2)
    return room === 0 ? 0 : Math.min(room, Math.max(-room, offset))
}

/** `zoom` within its bounds: the scale between 1 and `MAX_SCALE`, the image covering the viewport where it is larger. */
export function clampZoom(zoom: Zoom, content: Size, viewport: Size): Zoom {
    "worklet"
    const scale = Math.min(MAX_SCALE, Math.max(1, zoom.scale))
    return {
        scale,
        x: clampOffset(zoom.x, scale, content.width, viewport.width),
        y: clampOffset(zoom.y, scale, content.height, viewport.height),
    }
}

/**
 * The offset that keeps what was under `from` (a point from the viewport's centre) under `to` once scaled to `scale`:
 * a pinch's focal point, moving or not.
 */
export function zoomAround(zoom: Zoom, scale: number, from: { x: number; y: number }, to: { x: number; y: number }): Zoom {
    "worklet"
    const contentX = (from.x - zoom.x) / zoom.scale
    const contentY = (from.y - zoom.y) / zoom.scale
    return { scale, x: to.x - scale * contentX, y: to.y - scale * contentY }
}

/** A double tap: zoomed in on the tapped point (from the viewport's centre), or back to the whole image when zoomed. */
export function doubleTapZoom(zoom: Zoom, point: { x: number; y: number }, content: Size, viewport: Size): Zoom {
    "worklet"
    if (isZoomed(zoom.scale)) return UNZOOMED
    return clampZoom(zoomAround(zoom, DOUBLE_TAP_SCALE, point, point), content, viewport)
}

/** How far a drag to close has gone, 0 to 1: the background fades with it. */
export function dismissProgress(dx: number, dy: number, viewport: Size): number {
    "worklet"
    return Math.min(1, Math.hypot(dx, dy) / (viewport.height * 0.4))
}

/** Let go there at that speed, the drag closes the viewer; else it springs back. */
export function shouldDismiss(dy: number, velocityY: number, viewport: Size): boolean {
    "worklet"
    if (Math.abs(dy) > Math.max(80, viewport.height * 0.15)) return true
    // A flick counts only in the direction the image went.
    return Math.abs(velocityY) > 900 && Math.sign(velocityY) === Math.sign(dy) && Math.abs(dy) > 20
}

/** The page a horizontal swipe settles on: the next one past a third of the width, or flicked; never past either end. */
export function pageAfterSwipe(index: number, count: number, dx: number, velocityX: number, width: number): number {
    "worklet"
    let step = 0
    if (dx < -width / 3 || (velocityX < -500 && dx < 0)) step = 1
    else if (dx > width / 3 || (velocityX > 500 && dx > 0)) step = -1
    return Math.min(count - 1, Math.max(0, index + step))
}

/** A swipe past the first or last page: it moves a third as far. */
export function pagerDrag(index: number, count: number, dx: number): number {
    "worklet"
    const pastEnd = (index === 0 && dx > 0) || (index === count - 1 && dx < 0)
    return pastEnd ? dx / 3 : dx
}

/**
 * The transform that lays the image, shown whole in the viewport, over its place in the conversation: it grows from
 * there as the viewer opens. Scaled to cover that place, as the conversation crops it.
 */
export function originZoom(origin: Frame, content: Size, viewport: Size): Zoom {
    "worklet"
    return {
        scale: Math.max(origin.width / content.width, origin.height / content.height),
        x: origin.x + origin.width / 2 - viewport.width / 2,
        y: origin.y + origin.height / 2 - viewport.height / 2,
    }
}

/** Whether a measured place can be grown from or shrunk back to: a real size, at least partly on screen. */
export function isVisibleFrame(frame: Frame | null, viewport: Size): frame is Frame {
    if (!frame || frame.width < 1 || frame.height < 1) return false
    return frame.x + frame.width > 0 && frame.x < viewport.width && frame.y + frame.height > 0 && frame.y < viewport.height
}
