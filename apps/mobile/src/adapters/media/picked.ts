import { MAX_IMAGE_SIDE, type ImagePreview } from "@pinai/domain/models/image-preview"

export type PickedKind = "photo" | "file"

/** Something the user chose to send, still where the picker left it: a readable `file://` in the app's cache. */
export interface PickedItem {
    uri: string
    name: string
    mimeType: string
    size: number
    /** A photo (Photos, Camera) is reduced before it is sent; a file (File) goes as it is. */
    kind: PickedKind
    /** A photo's size as it shows, its orientation applied. */
    width?: number
    height?: number
}

export type PickOutcome = { kind: "picked"; items: PickedItem[] } | { kind: "cancelled" }

/** `canAskAgain` false: Android won't ask any more, only the app's settings can allow the camera. */
export type CameraOutcome = PickOutcome | { kind: "camera-refused"; canAskAgain: boolean }

export const MAX_PHOTO_SIDE = 2048
export const PHOTO_QUALITY = 0.8

/** A size brought within `maxSide` on its longest side, its ratio kept; never enlarged. */
export function fitWithin(width: number, height: number, maxSide = MAX_PHOTO_SIDE): { width: number; height: number } {
    const scale = Math.min(1, maxSide / Math.max(width, height))
    return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) }
}

/** The box a photo is decoded into: its reduced size, or the square of the longest side when the picker gave none. */
export function reductionBox(width?: number, height?: number): { maxWidth: number; maxHeight: number } {
    if (!isSide(width) || !isSide(height)) return { maxWidth: MAX_PHOTO_SIDE, maxHeight: MAX_PHOTO_SIDE }
    const fitted = fitWithin(width, height)
    return { maxWidth: fitted.width, maxHeight: fitted.height }
}

// The web's: more components along the longer side.
export function blurhashComponents(width: number, height: number): [number, number] {
    return width >= height ? [4, 3] : [3, 4]
}

/** What receivers take of a preview (`imagePreviewOf`): whole sides within `MAX_IMAGE_SIDE`, else none. */
export function previewOf(width: number, height: number, blurhash: string | null): ImagePreview | null {
    if (!isSide(width) || !isSide(height) || width > MAX_IMAGE_SIDE || height > MAX_IMAGE_SIDE) return null
    return { width, height, blurhash }
}

// An animation the JPEG would freeze; a GIF carries no camera metadata.
export function keepsOriginal(mimeType: string): boolean {
    return mimeType === "image/gif"
}

export function isImage(mimeType: string): boolean {
    return mimeType.startsWith("image/")
}

/** A reduced photo's name: its own, as a JPEG. */
export function jpegName(name: string): string {
    const stem = name.replace(/\.[^./]*$/, "")
    return `${stem || "photo"}.jpg`
}

/** A photo the camera took, named by when: `photo-20261222-103015.jpg`, the phone's time. */
export function photoName(at: Date): string {
    const two = (n: number) => String(n).padStart(2, "0")
    const day = `${at.getFullYear()}${two(at.getMonth() + 1)}${two(at.getDate())}`
    return `photo-${day}-${two(at.getHours())}${two(at.getMinutes())}${two(at.getSeconds())}.jpg`
}

const TYPES: Record<string, string> = {
    jpg: "image/jpeg",
    jpeg: "image/jpeg",
    png: "image/png",
    gif: "image/gif",
    webp: "image/webp",
    heic: "image/heic",
    heif: "image/heif",
    avif: "image/avif",
}

/** The type a picker gave, else the name's for an image, else `application/octet-stream`. */
export function typeOf(name: string, given?: string | null): string {
    if (given) return given
    const extension = /\.([^./]+)$/.exec(name)?.[1]?.toLowerCase()
    return (extension && TYPES[extension]) || "application/octet-stream"
}

/** Whether `uri` names something inside the directory `directoryUri`: only the app's own cache is ever deleted. */
export function isInside(uri: string, directoryUri: string): boolean {
    const directory = directoryUri.endsWith("/") ? directoryUri : `${directoryUri}/`
    return uri.startsWith(directory) && !uri.slice(directory.length).split("/").includes("..")
}

function isSide(value: number | undefined): value is number {
    return value !== undefined && Number.isInteger(value) && value > 0
}
