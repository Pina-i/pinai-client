import { ChevronLeft, Copy, type LucideIcon, Pencil, Plus, Reply } from "lucide-react-native"
import { useEffect, useState } from "react"
import { Keyboard, Pressable, Text, View } from "react-native"
import { StyleSheet, useUnistyles } from "react-native-unistyles"
import { Group, GroupRow } from "@/presentation/molecules/group/group"
import { EmojiPicker } from "@/presentation/organisms/emoji-picker/emoji-picker"
import type { QuickReaction } from "./message-actions"

interface MessageActionsSheetProps {
    /** Absent where the user can't react. */
    reactions: QuickReaction[] | null
    onReact: (emoji: string) => void
    /** The full picker, in the sheet's place. */
    onMoreEmojis: () => void
    onReply?: () => void
    onEdit?: () => void
    onCopy?: () => void
}

/** What a long press on a message offers: the quick reactions on top, then what to do with it. Its parent `Sheet` holds it. */
export function MessageActionsSheet({ reactions, onReact, onMoreEmojis, onReply, onEdit, onCopy }: MessageActionsSheetProps) {
    const { theme } = useUnistyles()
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
                    <Pressable
                        accessibilityRole="button"
                        accessibilityLabel="More emojis"
                        onPress={onMoreEmojis}
                        style={({ pressed }) => [styles.reaction, pressed && styles.pressed]}
                    >
                        <Plus
                            size={22}
                            color={theme.colors.mutedForeground}
                            strokeWidth={1.9}
                        />
                    </Pressable>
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

interface MessageEmojiPickerProps {
    /** The user's own reactions on the message, marked. */
    chosen: readonly string[]
    onPick: (emoji: string) => void
    onBack: () => void
}

/** The sheet's full picker, back to the actions on its arrow. */
export function MessageEmojiPicker({ chosen, onPick, onBack }: MessageEmojiPickerProps) {
    const { theme } = useUnistyles()
    const keyboard = useKeyboardHeight()
    return (
        <View style={styles.picker}>
            <View style={styles.pickerHead}>
                <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Back to message actions"
                    onPress={onBack}
                    style={({ pressed }) => [styles.back, pressed && styles.pressed]}
                >
                    <ChevronLeft
                        size={22}
                        color={theme.colors.mutedForeground}
                        strokeWidth={1.9}
                    />
                </Pressable>
                <Text
                    accessibilityRole="header"
                    style={styles.pickerTitle}
                >
                    React
                </Text>
            </View>
            <EmojiPicker
                chosen={chosen}
                onPick={onPick}
            />
            <View style={styles.keyboardSpace(keyboard)} />
        </View>
    )
}

// The sheet's `Modal` is its own window, edge to edge: Android resizes nothing and Reanimated's keyboard follows the
// activity's window only. Where the keyboard's events reach it, the grid ends above the keyboard; else dragging the
// grid dismisses it.
function useKeyboardHeight(): number {
    const [height, setHeight] = useState(0)
    useEffect(() => {
        const shown = Keyboard.addListener("keyboardDidShow", (event) => setHeight(event.endCoordinates.height))
        const hidden = Keyboard.addListener("keyboardDidHide", () => setHeight(0))
        return () => {
            shown.remove()
            hidden.remove()
        }
    }, [])
    return height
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

const styles = StyleSheet.create((theme, rt) => ({
    content: { gap: 14 },
    picker: {
        height: rt.screen.height * 0.7,
        flexShrink: 1,
        gap: 8,
    },
    pickerHead: {
        flexDirection: "row",
        alignItems: "center",
        gap: 4,
        marginLeft: -10,
    },
    back: {
        width: 44,
        height: 44,
        alignItems: "center",
        justifyContent: "center",
        borderRadius: 22,
    },
    keyboardSpace: (height: number) => ({ height }),
    pickerTitle: {
        fontFamily: "DM Sans",
        fontSize: 16,
        fontWeight: "600",
        color: theme.colors.foreground,
    },
    reactions: {
        flexDirection: "row",
        gap: 4,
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
