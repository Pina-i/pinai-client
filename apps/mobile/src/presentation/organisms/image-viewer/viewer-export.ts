import type { SaveOutcome, ShareOutcome } from "@/ioc"

// The extension a gallery and the receiving apps read the type from, the first one written for a type.
const EXTENSIONS: Readonly<Record<string, readonly string[]>> = {
    "image/jpeg": ["jpg", "jpeg"],
    "image/png": ["png"],
    "image/gif": ["gif"],
    "image/webp": ["webp"],
    "image/heic": ["heic"],
}
const IMAGE_EXTENSIONS = new Set([...Object.values(EXTENSIONS).flat(), "heif"])
// The IdP only ever holds this name: a key carrying it knows no other.
const PLACEHOLDER = "encrypted"
// eslint-disable-next-line no-control-regex
const UNWRITABLE = /[/\\\u0000-\u001f\u007f]/g

/** What the viewer says once a save or a share ended: `fleeting` goes by itself, `settings` offers the app's settings. */
export interface ExportNotice {
    text: string
    fleeting: boolean
    settings: boolean
}

/**
 * The name an image leaves Pīna'i under: its sender's, without path separators, else `image-<yyyymmdd-hhmmss>`; its
 * extension the type's, so the gallery and the receiving apps read it as what it is.
 */
export function exportName(key: { original_filename: string; mime_type: string }, at: Date): string {
    const known = EXTENSIONS[key.mime_type.toLowerCase()]
    const name = key.original_filename === PLACEHOLDER ? "" : key.original_filename.replace(UNWRITABLE, "").trim()
    const dot = name.lastIndexOf(".")
    // A leading dot would hide the file from the gallery.
    const stem = (dot === -1 ? name : name.slice(0, dot)).replace(/^\.+/, "").trim()
    const extension = dot === -1 ? "" : name.slice(dot + 1)
    const lower = extension.toLowerCase()
    if (stem === "") return `image-${stamp(at)}.${known?.[0] ?? "jpg"}`
    if (!known) return `${stem}.${extension || "jpg"}`
    if (known.includes(lower)) return `${stem}.${extension}`
    // Another image type's extension is replaced; anything else was part of the name.
    return `${lower === "" || IMAGE_EXTENSIONS.has(lower) ? stem : `${stem}.${extension}`}.${known[0]}`
}

export function saveNotice(outcome: SaveOutcome): ExportNotice {
    switch (outcome.kind) {
        case "saved":
            return { text: "Saved to your gallery", fleeting: true, settings: false }
        case "refused":
            return { text: "Pīna'i can't save to your gallery.", fleeting: false, settings: !outcome.canAskAgain }
        case "failed":
            return { text: "Couldn't save the image.", fleeting: false, settings: false }
    }
}

/** Nothing once shared: the sheet said it all, and closing it is no failure. */
export function shareNotice(outcome: ShareOutcome): ExportNotice | null {
    return outcome.kind === "failed" ? { text: "Couldn't share the image.", fleeting: false, settings: false } : null
}

function stamp(at: Date): string {
    const two = (n: number) => String(n).padStart(2, "0")
    return `${at.getFullYear()}${two(at.getMonth() + 1)}${two(at.getDate())}-${two(at.getHours())}${two(at.getMinutes())}${two(at.getSeconds())}`
}
