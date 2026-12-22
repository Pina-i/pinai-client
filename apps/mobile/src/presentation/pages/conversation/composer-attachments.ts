import { MAX_ATTACHMENT_BYTE_SIZE, MAX_ATTACHMENTS_PER_MESSAGE, type AttachmentDraft, type DraftStage } from "@pinai/domain/models/attachment-draft"
import { formatBytes } from "@pinai/domain/models/file"

export type AttachSource = "photos" | "camera" | "file"

export interface AttachSourceRow {
    source: AttachSource
    label: string
    detail: string
    enabled: boolean
}

/** What the strip says beside it: an add's refusals, the camera refused, a picker that didn't open. */
export type AttachNotice =
    { kind: "lines"; lines: string[] } | { kind: "camera-off"; canAskAgain: boolean } | { kind: "picker-failed"; source: AttachSource }

export type TileState = { kind: "preparing" } | { kind: "uploading"; percent: number } | { kind: "ready" } | { kind: "failed" }

// A reduced photo is a megabyte or two; a 50 MB file or GIF would only push the cache's other images out.
export const SEED_MAX_BYTES = 4 * 1024 * 1024

/** Whether a sent attachment's plaintext is kept to show at once in the conversation: a photo, small enough. */
export function worthSeeding(kind: "photo" | "file", read: { mimeType: string; bytes: Uint8Array }): boolean {
    return kind === "photo" && read.mimeType.startsWith("image/") && read.bytes.byteLength <= SEED_MAX_BYTES
}

export function roomLeft(draft: AttachmentDraft): number {
    return Math.max(0, MAX_ATTACHMENTS_PER_MESSAGE - draft.length)
}

/** The sheet's rows: with no room left, each says so and opens nothing. */
export function attachSources(room: number): AttachSourceRow[] {
    const full = `No room: ${MAX_ATTACHMENTS_PER_MESSAGE} attachments at most`
    const enabled = room > 0
    return [
        { source: "photos", label: "Photos", detail: enabled ? (room === 1 ? "One photo" : `Up to ${room} photos`) : full, enabled },
        { source: "camera", label: "Camera", detail: enabled ? "Take a photo" : full, enabled },
        { source: "file", label: "File", detail: enabled ? `Any file up to ${formatBytes(MAX_ATTACHMENT_BYTE_SIZE)}, sent as it is` : full, enabled },
    ]
}

// Reading, reducing and sealing come before the upload's first progress: until then nothing can be measured.
export function tileState(stage: DraftStage): TileState {
    switch (stage.kind) {
        case "uploading":
            return stage.progress > 0 ? { kind: "uploading", percent: Math.round(stage.progress * 100) } : { kind: "preparing" }
        case "ready":
            return { kind: "ready" }
        case "failed":
            return { kind: "failed" }
    }
}

export function tileStatusText(state: TileState): string | null {
    switch (state.kind) {
        case "preparing":
            return "Preparing…"
        case "uploading":
            return `${state.percent} %`
        case "ready":
            return null
        case "failed":
            return "Couldn't upload"
    }
}

/** A tile as a screen reader hears it: its name, a file's size, how its upload goes. */
export function tileLabel(file: { name: string; size: number; kind: "photo" | "file" }, state: TileState): string {
    const parts = [file.kind === "file" ? `${file.name}, ${formatBytes(file.size)}` : file.name]
    if (state.kind === "preparing") parts.push("preparing")
    if (state.kind === "uploading") parts.push(`uploading, ${state.percent} percent`)
    if (state.kind === "failed") parts.push("couldn't be uploaded")
    return parts.join(", ")
}

export function noticeLines(notice: AttachNotice): string[] {
    switch (notice.kind) {
        case "lines":
            return notice.lines
        case "camera-off":
            return [notice.canAskAgain ? "Pīna'i wasn't allowed to use the camera." : "The camera is off for Pīna'i. Allow it in the app's settings."]
        case "picker-failed":
            return [
                notice.source === "photos"
                    ? "Couldn't open your photos."
                    : notice.source === "camera"
                      ? "Couldn't open the camera."
                      : "Couldn't open your files.",
            ]
    }
}

/** Only Android's settings can turn the camera back on once it stopped asking. */
export function offersSettings(notice: AttachNotice): boolean {
    return notice.kind === "camera-off" && !notice.canAskAgain
}
