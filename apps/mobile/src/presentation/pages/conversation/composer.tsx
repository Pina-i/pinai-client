import { Check, Paperclip, Send } from "lucide-react-native"
import type { RefObject } from "react"
import { Pressable, TextInput, type TextInputInstance, View } from "react-native"
import { StyleSheet, useUnistyles } from "react-native-unistyles"

interface ComposerProps {
    name: string
    draft: string
    onDraft: (text: string) => void
    onSend: () => void
    /** Send, or Save while editing, may be pressed. */
    canSend: boolean
    /** The 📎, where the next send may carry attachments. */
    onAttach?: () => void
    inputRef: RefObject<TextInputInstance | null>
    /** The field holds a message's new text: the button saves it. */
    editing?: boolean
}

/** The prototype's composer: 📎, the field and Send, or ✓ while editing. */
export function Composer({ name, draft, onDraft, onSend, canSend, onAttach, inputRef, editing = false }: ComposerProps) {
    const { theme } = useUnistyles()
    const label = editing ? "Edit message" : name ? `Message ${name}` : "Message"
    const Icon = editing ? Check : Send

    return (
        <View style={[styles.composer, onAttach && styles.withAttach]}>
            {onAttach && (
                <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Attach"
                    onPress={onAttach}
                    style={({ pressed }) => [styles.attach, pressed && styles.attachPressed]}
                >
                    <Paperclip
                        size={19}
                        color={theme.colors.mutedForeground}
                        strokeWidth={1.9}
                    />
                </Pressable>
            )}
            <TextInput
                ref={inputRef}
                accessibilityLabel={label}
                placeholder={label}
                placeholderTextColor={theme.colors.mutedForeground}
                value={draft}
                onChangeText={onDraft}
                multiline
                style={styles.field}
            />
            <Pressable
                accessibilityRole="button"
                accessibilityLabel={editing ? "Save edit" : "Send"}
                accessibilityState={{ disabled: !canSend }}
                disabled={!canSend}
                onPress={onSend}
                style={({ pressed }) => [styles.send, !canSend && styles.sendEmpty, pressed && styles.pressed]}
            >
                <Icon
                    size={16}
                    color={canSend ? theme.colors.actionForeground : theme.colors.mutedForeground}
                    strokeWidth={editing ? 2.2 : 1.9}
                />
            </Pressable>
        </View>
    )
}

const styles = StyleSheet.create((theme) => ({
    composer: {
        minHeight: 52,
        flexDirection: "row",
        alignItems: "flex-end",
        gap: 6,
        paddingVertical: 4,
        paddingLeft: 14,
        paddingRight: 4,
        borderRadius: 26,
        borderWidth: 1,
        borderColor: theme.colors.border,
        backgroundColor: theme.colors.surface1,
    },
    withAttach: {
        paddingLeft: 4,
    },
    attach: {
        width: 44,
        height: 44,
        alignItems: "center",
        justifyContent: "center",
        borderRadius: 22,
    },
    attachPressed: {
        backgroundColor: theme.colors.surface3,
    },
    field: {
        flex: 1,
        minWidth: 0,
        maxHeight: 132,
        minHeight: 44,
        paddingVertical: 11,
        paddingHorizontal: 4,
        fontFamily: "DM Sans",
        fontSize: 14,
        lineHeight: 20,
        color: theme.colors.foreground,
    },
    send: {
        width: 44,
        height: 44,
        alignItems: "center",
        justifyContent: "center",
        borderRadius: 22,
        backgroundColor: theme.colors.action,
    },
    sendEmpty: {
        backgroundColor: theme.colors.surface3,
    },
    pressed: {
        transform: [{ scale: 0.96 }],
    },
}))
