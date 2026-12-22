import type { LocalFile } from "@pinai/domain/models/file"
import type { ImagePreview } from "@pinai/domain/models/image-preview"
import { File, Paths } from "expo-file-system"
import { Image } from "expo-image"
import { ImageManipulator, SaveFormat } from "expo-image-manipulator"
import {
    blurhashComponents,
    isImage,
    isInside,
    jpegName,
    keepsOriginal,
    MAX_PHOTO_SIDE,
    PHOTO_QUALITY,
    previewOf,
    reductionBox,
    type PickedItem,
} from "./picked"

// Enough pixels for a blurhash, as the web samples them.
const BLURHASH_SAMPLE = 32

/**
 * A picked item as the upload seals it: a photo reduced first (JPEG, 2048 px at most, its metadata gone with the
 * re-encoding), its size and blurhash known; a file read as it is, an image's preview read from it.
 */
export async function readPicked(item: PickedItem): Promise<LocalFile> {
    if (item.kind === "photo" && !keepsOriginal(item.mimeType)) return readReduced(item)
    const bytes = await new File(item.uri).bytes()
    const preview = isImage(item.mimeType) ? await probe(item.uri).catch(() => null) : null
    return { name: item.name, mimeType: item.mimeType, bytes, ...(preview && { preview }) }
}

/** What the pickers left in the app's cache, deleted once the draft no longer holds it; anything else left alone. */
export function discardPicked(items: readonly PickedItem[]): void {
    for (const item of items) if (isInside(item.uri, Paths.cache.uri)) deleteQuietly(item.uri)
}

async function readReduced(item: PickedItem): Promise<LocalFile> {
    const reduced = await reduce(item)
    try {
        const [bytes, blurhash] = await Promise.all([
            new File(reduced.uri).bytes(),
            blurhashOf(reduced.uri, reduced.width, reduced.height).catch(() => null),
        ])
        const preview = previewOf(reduced.width, reduced.height, blurhash)
        return { name: jpegName(item.name), mimeType: "image/jpeg", bytes, ...(preview && { preview }) }
    } finally {
        deleteQuietly(reduced.uri)
    }
}

// The pixels alone are encoded again: none of the original's EXIF (GPS, camera, time) is written.
async function reduce(item: PickedItem): Promise<{ uri: string; width: number; height: number }> {
    const context = ImageManipulator.manipulate(item.uri, reductionBox(item.width, item.height))
    try {
        const image = await context.renderAsync()
        try {
            return await image.saveAsync({ format: SaveFormat.JPEG, compress: PHOTO_QUALITY })
        } finally {
            image.release()
        }
    } finally {
        context.release()
    }
}

// An image sent as a file: its size within 2048 px, as receivers lay it out, its ratio kept.
async function probe(uri: string): Promise<ImagePreview | null> {
    const context = ImageManipulator.manipulate(uri, { maxWidth: MAX_PHOTO_SIDE, maxHeight: MAX_PHOTO_SIDE })
    let width: number
    let height: number
    try {
        const image = await context.renderAsync()
        ;({ width, height } = image)
        image.release()
    } finally {
        context.release()
    }
    return previewOf(width, height, await blurhashOf(uri, width, height).catch(() => null))
}

async function blurhashOf(uri: string, width: number, height: number): Promise<string | null> {
    const sample = await Image.loadAsync(uri, { maxWidth: BLURHASH_SAMPLE, maxHeight: BLURHASH_SAMPLE })
    try {
        return await Image.generateBlurhashAsync(sample, blurhashComponents(width, height))
    } finally {
        sample.release()
    }
}

function deleteQuietly(uri: string): void {
    try {
        const file = new File(uri)
        if (file.exists) file.delete()
    } catch {
        // Gone already, or never written: nothing to keep.
    }
}
