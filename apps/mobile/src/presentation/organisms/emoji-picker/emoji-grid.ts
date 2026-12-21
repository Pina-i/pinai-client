import { emojisByCategory, type PickerEmoji } from "@pinai/domain/models/emoji-picker"

export const MIN_CELL = 44
const MAX_COLUMNS = 8
const MIN_COLUMNS = 6

export type GridRow =
    { kind: "heading"; key: string; label: string; group: number } | { kind: "emojis"; key: string; emojis: PickerEmoji[]; group: number }

/** As many columns as cells of `MIN_CELL` fit, between six and eight. */
export function gridColumns(width: number): number {
    return Math.max(MIN_COLUMNS, Math.min(MAX_COLUMNS, Math.floor(width / MIN_CELL)))
}

function chunked(emojis: PickerEmoji[], columns: number, keyPrefix: string, group: number): GridRow[] {
    const rows: GridRow[] = []
    for (let at = 0; at < emojis.length; at += columns) {
        rows.push({ kind: "emojis", key: `${keyPrefix}:${at}`, emojis: emojis.slice(at, at + columns), group })
    }
    return rows
}

/** Every category under its heading, its emojis in rows of `columns`. */
export function categoryRows(emojis: readonly PickerEmoji[], columns: number): GridRow[] {
    return emojisByCategory(emojis).flatMap(({ category, emojis }) => [
        { kind: "heading" as const, key: `heading:${category.group}`, label: category.label, group: category.group },
        ...chunked(emojis, columns, `group:${category.group}`, category.group),
    ])
}

/** A search's emojis in rows, without headings. */
export function resultRows(emojis: PickerEmoji[], columns: number): GridRow[] {
    return chunked(emojis, columns, "found", -1)
}

export interface RowLayout {
    length: number
    offset: number
    index: number
}

/** Each row's place for `getItemLayout`: rows of fixed heights by kind. */
export function rowLayouts(rows: readonly GridRow[], heights: { heading: number; emojis: number }): RowLayout[] {
    let offset = 0
    return rows.map((row, index) => {
        const length = heights[row.kind]
        const layout = { length, offset, index }
        offset += length
        return layout
    })
}

export function headingIndex(rows: readonly GridRow[], group: number): number {
    return rows.findIndex((row) => row.kind === "heading" && row.group === group)
}
