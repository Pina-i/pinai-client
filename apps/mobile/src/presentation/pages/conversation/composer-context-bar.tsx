import type { LucideIcon } from "lucide-react-native"
import { X } from "lucide-react-native"
import { Pressable, Text, View } from "react-native"
import { StyleSheet, useUnistyles } from "react-native-unistyles"

interface ComposerContextBarProps {
    icon: LucideIcon
    /** What the next send does: "Replying to Mere". */
    eyebrow: string
    excerpt: string
    cancelLabel: string
    onCancel: () => void
}

/** Above the composer, what the next send is about — a reply, an edit — with ✕ to drop it. */
export function ComposerContextBar({ icon: Icon, eyebrow, excerpt, cancelLabel, onCancel }: ComposerContextBarProps) {
    const { theme } = useUnistyles()
    return (
        <View style={styles.bar}>
            <Icon
                size={15}
                color={theme.colors.chat}
                strokeWidth={1.9}
            />
            <View
                accessible
                accessibilityLiveRegion="polite"
                style={styles.text}
            >
                <Text
                    numberOfLines={1}
                    style={styles.eyebrow}
                >
                    {eyebrow}
                </Text>
                {excerpt !== "" && (
                    <Text
                        numberOfLines={1}
                        style={styles.excerpt}
                    >
                        {excerpt}
                    </Text>
                )}
            </View>
            <Pressable
                accessibilityRole="button"
                accessibilityLabel={cancelLabel}
                onPress={onCancel}
                hitSlop={6}
                style={({ pressed }) => [styles.cancel, pressed && styles.pressed]}
            >
                <X
                    size={16}
                    color={theme.colors.mutedForeground}
                    strokeWidth={1.9}
                />
            </Pressable>
        </View>
    )
}

const styles = StyleSheet.create((theme) => ({
    bar: {
        flexDirection: "row",
        alignItems: "center",
        gap: 10,
        paddingVertical: 6,
        paddingLeft: 14,
        paddingRight: 4,
        borderRadius: 18,
        borderWidth: 1,
        borderColor: theme.colors.border,
        backgroundColor: theme.colors.surface2,
    },
    text: {
        flex: 1,
        minWidth: 0,
        gap: 1,
    },
    eyebrow: {
        fontFamily: "DM Sans",
        fontSize: 12,
        fontWeight: "500",
        color: theme.colors.chat,
    },
    excerpt: {
        fontFamily: "DM Sans",
        fontSize: 13,
        color: theme.colors.mutedForeground,
    },
    cancel: {
        width: 36,
        height: 36,
        alignItems: "center",
        justifyContent: "center",
        borderRadius: 18,
    },
    pressed: {
        backgroundColor: theme.colors.surface3,
    },
}))
