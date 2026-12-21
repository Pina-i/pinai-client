/** An emojibase "compact" entry, as much of it as the picker reads. */
export interface EmojiRecord {
    label: string
    unicode: string
    tags?: readonly string[]
    group?: number
}

export interface PickerEmoji {
    emoji: string
    /** Its English name: what a screen reader says. */
    label: string
    /** The label and tags, lowercased once, so a keystroke compares with a plain `includes`. */
    searchText: string
    group: number
}

export interface EmojiCategory {
    group: number
    label: string
    icon: string
}

// emojibase's group 2 is the skin tones and hair parts, never sent on their own.
export const EMOJI_CATEGORIES: readonly EmojiCategory[] = [
    { group: 0, label: "Smileys & Emotion", icon: "😀" },
    { group: 1, label: "People & Body", icon: "👋" },
    { group: 3, label: "Animals & Nature", icon: "🐶" },
    { group: 4, label: "Food & Drink", icon: "🍔" },
    { group: 5, label: "Travel & Places", icon: "🚗" },
    { group: 6, label: "Activities", icon: "⚽" },
    { group: 7, label: "Objects", icon: "💡" },
    { group: 8, label: "Symbols", icon: "❤️" },
    { group: 9, label: "Flags", icon: "🏁" },
]

/** What the pickers offer, in the dataset's order: no regional indicator, no component, each without its skin tones. */
export function pickerEmojis(records: readonly EmojiRecord[]): PickerEmoji[] {
    return records
        .filter((record) => !record.label.startsWith("regional indicator") && record.group !== undefined && record.group !== 2)
        .map((record) => ({
            emoji: record.unicode,
            label: record.label,
            searchText: `${record.label} ${(record.tags ?? []).join(" ")}`.toLowerCase(),
            group: record.group as number,
        }))
}

export function matchesEmojiSearch(searchText: string, query: string): boolean {
    return searchText.includes(query.toLowerCase())
}

/** The emojis a search finds, in order; an empty search finds none. */
export function searchEmojis<E extends Pick<PickerEmoji, "searchText">>(emojis: readonly E[], query: string): E[] {
    const trimmed = query.trim()
    return trimmed ? emojis.filter((emoji) => matchesEmojiSearch(emoji.searchText, trimmed)) : []
}

/** The emojis under each category, in `EMOJI_CATEGORIES`' order; a category with none is left out. */
export function emojisByCategory<E extends Pick<PickerEmoji, "group">>(emojis: readonly E[]): { category: EmojiCategory; emojis: E[] }[] {
    return EMOJI_CATEGORIES.map((category) => ({ category, emojis: emojis.filter((emoji) => emoji.group === category.group) })).filter(
        (section) => section.emojis.length > 0
    )
}
