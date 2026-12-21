import { Copy, type LucideIcon, Pencil, Reply } from "lucide-react-native"
import { Pressable, Text, View } from "react-native"
import { StyleSheet, useUnistyles } from "react-native-unistyles"
import { Group, GroupRow } from "@/presentation/molecules/group/group"
import type { QuickReaction } from "./message-actions"

interface MessageActionsSheetProps {
    /** Absent where the user can't react. */
    reactions: QuickReaction[] | null
    onReact: (emoji: string) => void
    onReply?: () => void
    onEdit?: () => void
    onCopy?: () => void
}

/** What a long press on a message offers: the quick reactions on top, then what to do with it. Its parent `Sheet` holds it. */
export function MessageActionsSheet({ reactions, onReact, onReply, onEdit, onCopy }: MessageActionsSheetProps) {
    return (
        <View style={styles.content}>
            {reactions && (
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
            )}
            <Group>
                {onReply && (
                    <ActionRow
                        icon={Reply}
                        label="Reply"
                        onPress={onReply}
                    />
                )}
                {onEdit && (
                    <ActionRow
                        icon={Pencil}
                        label="Edit"
                        onPress={onEdit}
                    />
                )}
                {onCopy && (
                    <ActionRow
                        icon={Copy}
                        label="Copy text"
                        onPress={onCopy}
                    />
                )}
            </Group>
        </View>
    )
}

function ActionRow({ icon: Icon, label, onPress }: { icon: LucideIcon; label: string; onPress: () => void }) {
    const { theme } = useUnistyles()
    return (
        <GroupRow
            accessibilityLabel={label}
            onPress={onPress}
        >
            <Icon
                size={18}
                color={theme.colors.foreground}
                strokeWidth={1.9}
            />
            <Text style={styles.actionLabel}>{label}</Text>
        </GroupRow>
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
    actionLabel: {
        flex: 1,
        fontFamily: "DM Sans",
        fontSize: 15,
        color: theme.colors.foreground,
    },
}))
