import type { PickerEmoji } from "@pinai/domain/models/emoji-picker"
import { describe, expect, it } from "vitest"
import { categoryRows, gridColumns, headingIndex, resultRows, rowLayouts } from "../src/presentation/organisms/emoji-picker/emoji-grid"

function emoji(emoji: string, group: number): PickerEmoji {
    return { emoji, label: emoji, searchText: emoji, group }
}

const smileys = ["😀", "😃", "😄"].map((e) => emoji(e, 0))
const animals = ["🐶", "🐱"].map((e) => emoji(e, 3))

describe("gridColumns", () => {
    it("fits cells of 44 dp, between six and eight columns", () => {
        expect(gridColumns(371)).toBe(8)
        expect(gridColumns(320)).toBe(7)
        expect(gridColumns(200)).toBe(6)
        expect(gridColumns(600)).toBe(8)
    })
})

describe("categoryRows", () => {
    it("puts each category under its heading, in rows of the columns", () => {
        const rows = categoryRows([...animals, ...smileys], 2)
        expect(rows.map((row) => (row.kind === "heading" ? row.label : row.emojis.map((e) => e.emoji).join("")))).toEqual([
            "Smileys & Emotion",
            "😀😃",
            "😄",
            "Animals & Nature",
            "🐶🐱",
        ])
        expect(new Set(rows.map((row) => row.key)).size).toBe(rows.length)
    })

    it("finds a category's heading", () => {
        const rows = categoryRows([...smileys, ...animals], 2)
        expect(headingIndex(rows, 3)).toBe(3)
        expect(headingIndex(rows, 9)).toBe(-1)
    })
})

describe("resultRows", () => {
    it("lays a search's emojis out without headings", () => {
        const rows = resultRows([...smileys, ...animals], 4)
        expect(rows.map((row) => row.kind)).toEqual(["emojis", "emojis"])
        expect(resultRows([], 4)).toEqual([])
    })
})

describe("rowLayouts", () => {
    it("adds each row's height to the next one's offset", () => {
        const rows = categoryRows([...smileys, ...animals], 2)
        expect(rowLayouts(rows, { heading: 30, emojis: 46 }).map((layout) => layout.offset)).toEqual([0, 30, 76, 122, 152])
    })
})
