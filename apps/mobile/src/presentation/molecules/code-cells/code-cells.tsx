import { Text, useWindowDimensions, View } from "react-native"
import { StyleSheet } from "react-native-unistyles"
import { Skeleton } from "@/presentation/atoms/skeleton/skeleton"

const GAP = 6
const DOT = 6 + 8
const CELL_HEIGHT = 64
const CELL_RADIUS = 14
// The screen's and the card's side padding: the six cells share what is left.
const AROUND = 2 * 20 + 2 * 16 + 2

/** The approval code, 3 + 3, large: what another device types. Its cells' shape while it is on its way, empty cells when there is none. */
export function CodeCells({ halves, loading }: { halves: [string, string] | null; loading: boolean }) {
    const { width } = useWindowDimensions()
    const cell = Math.min(48, Math.floor((width - AROUND - DOT - 6 * GAP) / 6))
    const [first, second] = halves ?? ["", ""]
    const spelled = (half: string) => half.split("").join(" ")
    return (
        <View
            accessible
            accessibilityLiveRegion="polite"
            accessibilityState={{ busy: loading }}
            accessibilityLabel={halves ? `Approval code ${spelled(first)}, ${spelled(second)}` : loading ? "Approval code coming" : "No approval code"}
            style={styles.row}
        >
            {[0, 1, 2].map((i) => (
                <Cell
                    key={i}
                    width={cell}
                    digit={loading ? null : (first[i] ?? "")}
                />
            ))}
            <View style={styles.dot} />
            {[0, 1, 2].map((i) => (
                <Cell
                    key={i}
                    width={cell}
                    digit={loading ? null : (second[i] ?? "")}
                />
            ))}
        </View>
    )
}

/** `digit` — `null` while it is on its way. */
function Cell({ width, digit }: { width: number; digit: string | null }) {
    if (digit === null) return <Skeleton style={styles.place(width)} />
    return (
        <View style={styles.cell(width)}>
            <Text style={styles.digit}>{digit}</Text>
            <View style={styles.underline} />
        </View>
    )
}

const styles = StyleSheet.create((theme) => ({
    row: {
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "center",
        gap: GAP,
    },
    place: (width: number) => ({
        width,
        height: CELL_HEIGHT,
        borderRadius: CELL_RADIUS,
    }),
    cell: (width: number) => ({
        width,
        height: CELL_HEIGHT,
        alignItems: "center",
        justifyContent: "center",
        borderRadius: CELL_RADIUS,
        borderWidth: 1.5,
        borderColor: theme.colors.border,
        backgroundColor: theme.colors.surface2,
    }),
    digit: {
        fontFamily: "Instrument Serif",
        fontSize: 40,
        color: theme.colors.foreground,
    },
    underline: {
        position: "absolute",
        left: 12,
        right: 12,
        bottom: 9,
        height: 2,
        borderRadius: 1,
        backgroundColor: theme.colors.action,
    },
    dot: {
        width: 6,
        height: 6,
        marginHorizontal: 4,
        borderRadius: 3,
        backgroundColor: theme.colors.borderStrong,
    },
}))
