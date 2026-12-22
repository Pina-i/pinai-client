import * as DocumentPicker from "expo-document-picker"
import { File } from "expo-file-system"
import * as ImagePicker from "expo-image-picker"
import { isImage, photoName, typeOf, type CameraOutcome, type PickedItem, type PickOutcome } from "./picked"

const CANCELLED = { kind: "cancelled" } as const

/** Android's photo picker, photos only, up to `limit` at once: no permission asked. */
export async function pickPhotos(limit: number): Promise<PickOutcome> {
    if (limit < 1) return CANCELLED
    const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ["images"],
        allowsMultipleSelection: limit > 1,
        selectionLimit: limit,
        orderedSelection: true,
        quality: 1,
        exif: false,
    })
    if (result.canceled) return CANCELLED
    return { kind: "picked", items: result.assets.slice(0, limit).map((asset) => photoItem(asset, asset.fileName)) }
}

/** The camera, its permission asked first; a photo taken is named by when, the camera's file name meaning nothing. */
export async function takePhoto(): Promise<CameraOutcome> {
    let permission = await ImagePicker.getCameraPermissionsAsync()
    if (!permission.granted && permission.canAskAgain) permission = await ImagePicker.requestCameraPermissionsAsync()
    if (!permission.granted) return { kind: "camera-refused", canAskAgain: permission.canAskAgain }
    const result = await ImagePicker.launchCameraAsync({ mediaTypes: ["images"], quality: 1, exif: false })
    if (result.canceled) return CANCELLED
    return { kind: "picked", items: result.assets.slice(0, 1).map((asset) => photoItem(asset, photoName(new Date()))) }
}

/** Any file, one, copied into the app's cache so its uri reads as a `file://`. */
export async function pickFile(): Promise<PickOutcome> {
    const result = await DocumentPicker.getDocumentAsync({ type: "*/*", copyToCacheDirectory: true, multiple: false })
    if (result.canceled || result.assets.length === 0) return CANCELLED
    const asset = result.assets[0]
    const name = asset.name || "file"
    const item: PickedItem = {
        uri: asset.uri,
        name,
        mimeType: typeOf(name, asset.mimeType),
        size: asset.size ?? new File(asset.uri).size,
        kind: "file",
    }
    return { kind: "picked", items: [item] }
}

function photoItem(asset: ImagePicker.ImagePickerAsset, name: string | null | undefined): PickedItem {
    const named = name || photoName(new Date())
    const mimeType = typeOf(named, asset.mimeType)
    return {
        uri: asset.uri,
        name: named,
        mimeType: isImage(mimeType) ? mimeType : "image/jpeg",
        size: asset.fileSize ?? new File(asset.uri).size,
        kind: "photo",
        width: asset.width,
        height: asset.height,
    }
}
