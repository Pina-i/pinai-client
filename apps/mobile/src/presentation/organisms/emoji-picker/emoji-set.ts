import { type PickerEmoji, pickerEmojis } from "@pinai/domain/models/emoji-picker"

let held: PickerEmoji[] | null = null
let loading: Promise<PickerEmoji[]> | null = null

export function heldEmojis(): PickerEmoji[] | null {
    return held
}

// Imported on first use: the dataset is half a megabyte of JSON, kept off the app's start.
export function loadEmojis(): Promise<PickerEmoji[]> {
    loading ??= import("emojibase-data/en/compact.json").then(
        (data) => (held = pickerEmojis(data.default)),
        (error: unknown) => {
            loading = null
            throw error
        }
    )
    return loading
}
