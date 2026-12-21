import { Pressable, Text, View } from "react-native"
import { StyleSheet } from "react-native-unistyles"
import type { QuickReaction } from "./message-actions"

interface MessageActionsSheetProps {
    reactions: QuickReaction[]
    onReact: (emoji: string) => void
}

/** What a long press on a message offers: the quick reactions on top. Its parent `Sheet` holds it. */
export function MessageActionsSheet({ reactions, onReact }: MessageActionsSheetProps) {
    return (
        <View style={styles.content}>
            <View style={styles.reactions}>
                {reactions.map(({ emoji, reacted }) => (
                    <Pressable
                        key={emoji}
                        accessibilityRole="button"
                        accessibilityLabel={reacted ? `Remove ${emoji}` : `React with ${emoji}`}
                        accessibilityState={{ selected: reacted }}
                        onPress={() => onReact(emoji)}
                        style={({ pressed }) => [styles.reaction, reacted && styles.reacted, pressed && styles.pressed]}
                    >
                        <Text style={styles.emoji}>{emoji}</Text>
                    </Pressable>
                ))}
            </View>
        </View>
    )
}

const styles = StyleSheet.create((theme) => ({
    content: { gap: 14 },
    reactions: {
        flexDirection: "row",
        gap: 6,
    },
    reaction: {
        flex: 1,
        height: 50,
        alignItems: "center",
        justifyContent: "center",
        borderRadius: 16,
        borderWidth: 1,
        borderColor: theme.colors.border,
        backgroundColor: theme.colors.surface2,
    },
    reacted: {
        borderColor: theme.colors.chatLine,
        backgroundColor: theme.colors.chatSoft,
    },
    pressed: {
        backgroundColor: theme.colors.surface3,
    },
    emoji: {
        fontSize: 24,
    },
}))
