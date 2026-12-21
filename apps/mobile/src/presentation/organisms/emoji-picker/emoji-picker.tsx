import { EMOJI_CATEGORIES, type PickerEmoji, searchEmojis } from "@pinai/domain/models/emoji-picker"
import { Search, X } from "lucide-react-native"
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react"
import { ActivityIndicator, FlatList, Pressable, Text, TextInput, View, type ListViewToken } from "react-native"
import { StyleSheet, useUnistyles } from "react-native-unistyles"
import { categoryRows, gridColumns, type GridRow, headingIndex, MIN_CELL, resultRows, rowLayouts } from "./emoji-grid"
import { heldEmojis, loadEmojis } from "./emoji-set"

const HEADING_HEIGHT = 32
const VIEWABILITY = { itemVisiblePercentThreshold: 50 }

interface EmojiPickerProps {
    onPick: (emoji: string) => void
    /** Marked as already chosen: the user's own reactions, say. */
    chosen?: readonly string[]
}

/** Every emoji, by category or found by name: a search field, a category per button, the grid. It fills its parent. */
export function EmojiPicker({ onPick, chosen }: EmojiPickerProps) {
    const { theme } = useUnistyles()
    const emojis = useEmojiSet()
    const [query, setQuery] = useState("")
    const [width, setWidth] = useState(0)
    const [active, setActive] = useState(EMOJI_CATEGORIES[0].group)
    const listRef = useRef<FlatList<GridRow>>(null)

    const columns = gridColumns(width)
    const cell = width > 0 ? width / columns : MIN_CELL
    const searching = query.trim() !== ""
    const all = useMemo(() => (Array.isArray(emojis) ? categoryRows(emojis, columns) : []), [emojis, columns])
    const found = useMemo(
        () => (Array.isArray(emojis) && searching ? resultRows(searchEmojis(emojis, query), columns) : []),
        [emojis, searching, query, columns]
    )
    const rows = searching ? found : all
    const layouts = useMemo(() => rowLayouts(rows, { heading: HEADING_HEIGHT, emojis: cell }), [rows, cell])
    const chosenSet = useMemo(() => new Set(chosen), [chosen])
    const size = useMemo(() => ({ width: cell, height: cell }), [cell])

    const jump = (group: number) => {
        setActive(group)
        if (searching) {
            setQuery("")
            return
        }
        const index = headingIndex(all, group)
        if (index >= 0) listRef.current?.scrollToIndex({ index, animated: false })
    }
    const onViewable = useCallback(({ viewableItems }: { viewableItems: ListViewToken[] }) => {
        const first = viewableItems[0]?.item as GridRow | undefined
        if (first && first.group >= 0) setActive(first.group)
    }, [])
    const renderItem = useCallback(
        ({ item }: { item: GridRow }) =>
            item.kind === "heading" ? (
                <Text
                    accessibilityRole="header"
                    style={styles.heading}
                >
                    {item.label}
                </Text>
            ) : (
                <EmojiRow
                    emojis={item.emojis}
                    size={size}
                    chosen={chosenSet}
                    onPick={onPick}
                />
            ),
        [size, chosenSet, onPick]
    )

    return (
        <View style={styles.picker}>
            <View style={styles.search}>
                <Search
                    size={16}
                    color={theme.colors.mutedForeground}
                    strokeWidth={1.9}
                />
                <TextInput
                    accessibilityLabel="Search emojis"
                    placeholder="Search emoji"
                    placeholderTextColor={theme.colors.mutedForeground}
                    value={query}
                    onChangeText={setQuery}
                    autoCapitalize="none"
                    autoCorrect={false}
                    returnKeyType="search"
                    style={styles.field}
                />
                {query !== "" && (
                    <Pressable
                        accessibilityRole="button"
                        accessibilityLabel="Clear search"
                        hitSlop={8}
                        onPress={() => setQuery("")}
                        style={styles.clear}
                    >
                        <X
                            size={16}
                            color={theme.colors.mutedForeground}
                            strokeWidth={1.9}
                        />
                    </Pressable>
                )}
            </View>
            <View style={styles.categories}>
                {EMOJI_CATEGORIES.map((category) => {
                    const current = !searching && category.group === active
                    return (
                        <Pressable
                            key={category.group}
                            accessibilityRole="button"
                            accessibilityLabel={category.label}
                            accessibilityState={{ selected: current }}
                            onPress={() => jump(category.group)}
                            style={({ pressed }) => [styles.category, current && styles.categoryCurrent, pressed && styles.pressed]}
                        >
                            <Text style={[styles.categoryIcon, !current && styles.categoryIdle]}>{category.icon}</Text>
                        </Pressable>
                    )
                })}
            </View>
            <View
                style={styles.grid}
                onLayout={(event) => setWidth(event.nativeEvent.layout.width)}
            >
                {emojis === null ? (
                    <ActivityIndicator
                        style={styles.state}
                        color={theme.colors.mutedForeground}
                    />
                ) : emojis === "failed" ? (
                    <Text style={styles.empty}>Couldn’t load the emojis.</Text>
                ) : (
                    width > 0 && (
                        <FlatList
                            // A search and the categories are separate lists: leaving a search lands on the current category.
                            key={`${searching ? "found" : "all"}:${columns}`}
                            ref={listRef}
                            data={rows}
                            keyExtractor={(row) => row.key}
                            renderItem={renderItem}
                            getItemLayout={(_, index) => layouts[index] ?? { length: 0, offset: 0, index }}
                            initialScrollIndex={searching ? undefined : Math.max(0, headingIndex(all, active))}
                            initialNumToRender={10}
                            maxToRenderPerBatch={8}
                            windowSize={5}
                            removeClippedSubviews
                            onViewableItemsChanged={onViewable}
                            viewabilityConfig={VIEWABILITY}
                            keyboardShouldPersistTaps="handled"
                            keyboardDismissMode="on-drag"
                            ListEmptyComponent={<Text style={styles.empty}>No emoji found</Text>}
                        />
                    )
                )}
            </View>
        </View>
    )
}

function useEmojiSet(): PickerEmoji[] | "failed" | null {
    const [emojis, setEmojis] = useState<PickerEmoji[] | "failed" | null>(heldEmojis)
    useEffect(() => {
        if (emojis) return
        let live = true
        loadEmojis().then(
            (loaded) => live && setEmojis(loaded),
            () => live && setEmojis("failed")
        )
        return () => {
            live = false
        }
    }, [emojis])
    return emojis
}

interface EmojiRowProps {
    emojis: PickerEmoji[]
    size: { width: number; height: number }
    chosen: ReadonlySet<string>
    onPick: (emoji: string) => void
}

const EmojiRow = memo(function EmojiRow({ emojis, size, chosen, onPick }: EmojiRowProps) {
    return (
        <View style={styles.row}>
            {emojis.map((emoji) => {
                const marked = chosen.has(emoji.emoji)
                return (
                    <Pressable
                        key={emoji.emoji}
                        accessibilityRole="button"
                        accessibilityLabel={emoji.label}
                        accessibilityState={{ selected: marked }}
                        onPress={() => onPick(emoji.emoji)}
                        style={({ pressed }) => [styles.cell, size, marked && styles.chosen, pressed && styles.pressed]}
                    >
                        <Text style={styles.emoji}>{emoji.emoji}</Text>
                    </Pressable>
                )
            })}
        </View>
    )
})

const styles = StyleSheet.create((theme) => ({
    picker: { flex: 1, gap: 10 },
    search: {
        height: 44,
        flexDirection: "row",
        alignItems: "center",
        gap: 8,
        paddingHorizontal: 14,
        borderRadius: 14,
        borderWidth: 1,
        borderColor: theme.colors.border,
        backgroundColor: theme.colors.surface2,
    },
    field: {
        flex: 1,
        minWidth: 0,
        height: 44,
        paddingVertical: 0,
        fontFamily: "DM Sans",
        fontSize: 14,
        color: theme.colors.foreground,
    },
    clear: {
        width: 28,
        height: 28,
        alignItems: "center",
        justifyContent: "center",
    },
    categories: {
        flexDirection: "row",
        paddingBottom: 6,
        borderBottomWidth: 1,
        borderBottomColor: theme.colors.border,
    },
    category: {
        flex: 1,
        height: 44,
        alignItems: "center",
        justifyContent: "center",
        borderRadius: 12,
    },
    categoryCurrent: {
        backgroundColor: theme.colors.surface2,
    },
    categoryIcon: {
        fontSize: 19,
    },
    categoryIdle: {
        opacity: 0.55,
    },
    grid: { flex: 1 },
    heading: {
        height: HEADING_HEIGHT,
        paddingTop: 10,
        fontFamily: "DM Sans",
        fontSize: 12.5,
        color: theme.colors.mutedForeground,
    },
    row: { flexDirection: "row" },
    cell: {
        alignItems: "center",
        justifyContent: "center",
        borderRadius: 12,
    },
    chosen: {
        backgroundColor: theme.colors.chatSoft,
    },
    pressed: {
        backgroundColor: theme.colors.surface3,
    },
    emoji: {
        fontSize: 26,
    },
    state: { marginTop: 32 },
    empty: {
        marginTop: 32,
        textAlign: "center",
        fontFamily: "DM Sans",
        fontSize: 13.5,
        color: theme.colors.mutedForeground,
    },
}))
