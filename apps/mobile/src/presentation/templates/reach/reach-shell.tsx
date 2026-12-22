import type { ReactNode } from "react"
import { View } from "react-native"
import { StyleSheet } from "react-native-unistyles"
import { Logo } from "@/presentation/atoms/logo/logo"

const RAIL_WIDTH = 66

/** Reach: the rail at the left edge and the panel beside it; every other screen opens full width over them. */
export function ReachShell({ children }: { children: ReactNode }) {
    return (
        <View style={styles.screen}>
            <View
                accessibilityRole="menu"
                accessibilityLabel="Servers"
                style={styles.rail}
            >
                <View
                    accessibilityRole="button"
                    accessibilityLabel="Home"
                    accessibilityState={{ selected: true }}
                    style={styles.homeTile}
                >
                    <Logo size={18} />
                </View>
            </View>
            <View style={styles.content}>{children}</View>
        </View>
    )
}

const styles = StyleSheet.create((theme, rt) => ({
    screen: {
        flex: 1,
    },
    rail: {
        position: "absolute",
        top: rt.insets.top,
        left: 0,
        bottom: rt.insets.bottom,
        width: RAIL_WIDTH,
        alignItems: "center",
        paddingTop: 8,
        gap: 10,
    },
    homeTile: {
        width: 44,
        height: 44,
        alignItems: "center",
        justifyContent: "center",
        borderRadius: 16,
        borderWidth: 1,
        borderColor: theme.colors.chatLine,
        backgroundColor: theme.colors.surface2,
    },
    content: {
        flex: 1,
        marginLeft: RAIL_WIDTH,
    },
}))
