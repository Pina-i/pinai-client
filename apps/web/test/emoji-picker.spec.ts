import { describe, expect, it } from "vitest"
import { EMOJI_CATEGORIES, emojisByCategory, matchesEmojiSearch, pickerEmojis, searchEmojis } from "@pinai/domain/models/emoji-picker"

const records = [
    { label: "regional indicator A", unicode: "🇦" },
    { label: "grinning face", unicode: "😀", group: 0, tags: ["Face", "grin"] },
    { label: "light skin tone", unicode: "🏻", group: 2 },
    { label: "waving hand", unicode: "👋", group: 1, tags: ["hello"] },
    { label: "no group", unicode: "x" },
    { label: "red heart", unicode: "❤️", group: 8 },
]

describe("pickerEmojis", () => {
    it("drops regional indicators, components and entries without a group, keeping the order", () => {
        expect(pickerEmojis(records).map((emoji) => emoji.emoji)).toEqual(["😀", "👋", "❤️"])
    })

    it("keeps the label and lowercases the label and tags for search", () => {
        expect(pickerEmojis(records)[0]).toEqual({
            emoji: "😀",
            label: "grinning face",
            searchText: "grinning face face grin",
            group: 0,
        })
        expect(pickerEmojis(records)[2].searchText).toBe("red heart ")
    })
})

describe("searching", () => {
    const emojis = pickerEmojis(records)

    it("matches a substring of the label or a tag, whatever the case", () => {
        expect(matchesEmojiSearch("grinning face face grin", "GRIN")).toBe(true)
        expect(searchEmojis(emojis, "hello").map((emoji) => emoji.emoji)).toEqual(["👋"])
        expect(searchEmojis(emojis, " Hea ").map((emoji) => emoji.emoji)).toEqual(["❤️"])
    })

    it("finds nothing for an empty search or one nothing matches", () => {
        expect(searchEmojis(emojis, "  ")).toEqual([])
        expect(searchEmojis(emojis, "zebra")).toEqual([])
    })
})

describe("emojisByCategory", () => {
    it("groups in the categories' order and leaves empty ones out", () => {
        const sections = emojisByCategory(pickerEmojis(records))
        expect(sections.map((section) => section.category.label)).toEqual(["Smileys & Emotion", "People & Body", "Symbols"])
        expect(sections[2].emojis.map((emoji) => emoji.emoji)).toEqual(["❤️"])
    })

    it("offers no category for the components", () => {
        expect(EMOJI_CATEGORIES.some((category) => category.group === 2)).toBe(false)
    })
})
