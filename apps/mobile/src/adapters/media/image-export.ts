import { Directory, File, Paths } from "expo-file-system"
import { Album, Asset, getPermissionsAsync, requestPermissionsAsync } from "expo-media-library"
import { shareAsync } from "expo-sharing"
import { Platform } from "react-native"

/** An image's plaintext, leaving Pīna'i under `name`. */
export interface ExportedImage {
    bytes: Uint8Array
    name: string
    mimeType: string
}

/** `canAskAgain` false: Android won't ask any more, only the app's settings can allow it. */
export type SaveOutcome = { kind: "saved" } | { kind: "refused"; canAskAgain: boolean } | { kind: "failed" }

/** A share sheet the user closed without picking an app is `shared` too. */
export type ShareOutcome = { kind: "shared" } | { kind: "failed" }

const ALBUM = "Pīna'i"
const saving = new Directory(Paths.cache, "saving")
const shared = new Directory(Paths.cache, "shared")

// From Android 11 an app adds to MediaStore, an album (a folder) included, with no permission: before, the gallery's
// files are written directly (WRITE_EXTERNAL_STORAGE), and an album would be found by reading the library.
const savesWithoutPermission = Platform.OS === "android" && Platform.Version >= 30

/** Into the gallery: the plaintext written to the app's cache under its name, handed over, deleted at once. */
export async function saveImage(image: ExportedImage): Promise<SaveOutcome> {
    let permission: { granted: boolean; canAskAgain: boolean }
    try {
        permission = await savingPermission()
    } catch {
        return { kind: "failed" }
    }
    if (!permission.granted) return { kind: "refused", canAskAgain: permission.canAskAgain }
    // A directory of its own: the file keeps the image's name, which the gallery shows.
    const directory = new Directory(saving, crypto.randomUUID())
    try {
        const file = await writeIn(directory, image)
        if (savesWithoutPermission) await Album.create(ALBUM, [file.uri])
        else await Asset.create(file.uri)
        return { kind: "saved" }
    } catch {
        return { kind: "failed" }
    } finally {
        deleteQuietly(directory)
    }
}

/**
 * Android's share sheet. The receiving app may read the file after the sheet closes: it stays in `cache/shared/` until
 * the next share or the next launch.
 */
export async function shareImage(image: ExportedImage): Promise<ShareOutcome> {
    try {
        deleteQuietly(shared)
        const file = await writeIn(shared, image)
        try {
            await shareAsync(file.uri, { mimeType: image.mimeType })
        } catch (error) {
            deleteQuietly(file)
            throw error
        }
        return { kind: "shared" }
    } catch {
        return { kind: "failed" }
    }
}

/** What a share, or a save the app was killed during, left in the clear: emptied once at launch. */
export function clearExportedImages(): void {
    deleteQuietly(shared)
    deleteQuietly(saving)
}

// iOS adds to the library without reading it; Android before 11 asks to write to the shared storage.
async function savingPermission(): Promise<{ granted: boolean; canAskAgain: boolean }> {
    if (savesWithoutPermission) return { granted: true, canAskAgain: true }
    let permission = await getPermissionsAsync(true)
    if (!permission.granted && permission.canAskAgain) permission = await requestPermissionsAsync(true)
    return permission
}

async function writeIn(directory: Directory, image: ExportedImage): Promise<File> {
    directory.create({ intermediates: true, idempotent: true })
    const file = new File(directory, image.name)
    file.create({ overwrite: true })
    await file.write(image.bytes)
    return file
}

function deleteQuietly(entry: File | Directory): void {
    try {
        if (entry.exists) entry.delete()
    } catch {
        // Gone already: nothing left in the clear.
    }
}
