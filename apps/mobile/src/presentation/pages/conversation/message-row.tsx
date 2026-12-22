import { awaitsResend, canResend, undeliveredHint } from "@pinai/domain/models/dm"
import { isImageAttachment } from "@pinai/domain/models/image-preview"
import type { CachedTimelineMessage } from "@pinai/domain/ports/conversation-cache.port"
import { CircleAlert, File, Reply, RotateCcw } from "lucide-react-native"
import { memo, useMemo } from "react"
import { Pressable, Text, View } from "react-native"
import { GestureDetector, type PanGestureActiveEvent, usePanGesture } from "react-native-gesture-handler"
import Animated, { interpolate, ReduceMotion, useAnimatedStyle, useSharedValue, withSpring } from "react-native-reanimated"
import { StyleSheet, useUnistyles } from "react-native-unistyles"
import { scheduleOnRN } from "react-native-worklets"
import { Avatar } from "@/presentation/atoms/avatar/avatar"
import { timeOfDay } from "@/presentation/_libs/message-time"
import { AttachmentImage } from "@/presentation/molecules/attachment-image/attachment-image"
import type { WindowFrame } from "@/presentation/molecules/attachment-image/on-screen-images"
import { tint } from "@/theme/tint"
import { messageImages } from "./message-images"

const REPLY_AT = 64

interface MessageRowProps {
    message: CachedTimelineMessage
    /** It starts a run: its author and time show. */
    first: boolean
    own: boolean
    avatarUrl: string | null
    isGroup: boolean
    /** Its actions sheet is open: the row is marked. */
    selected: boolean
    onRetry: (messageId: string) => void
    /** A long press opens its actions; absent where it offers none. */
    onActions?: (messageId: string) => void
    /** Tapping a reaction toggles the user's own; absent where reacting isn't offered. */
    onToggleReaction?: (messageId: string, emoji: string) => void
    /** A swipe to the right replies to it; absent where replying isn't offered. */
    onReply?: (messageId: string) => void
    /** A tap on one of its images opens it full screen, growing from `frame`. */
    onOpenImage?: (messageId: string, attachmentId: string, frame: WindowFrame | null) => void
}

/** A message as the prototype's thread draws it: avatar, author in the serif, time, text, then what came with it. */
export const MessageRow = memo(function MessageRow({
    message,
    first,
    own,
    avatarUrl,
    isGroup,
    selected,
    onRetry,
    onActions,
    onToggleReaction,
    onReply,
    onOpenImage,
}: MessageRowProps) {
    const { theme } = useUnistyles()
    const swipe = useSwipeToReply(message.id, onReply)
    const time = timeOfDay(message.createdAt)
    const showRetry = own && awaitsResend(message)
    const undelivered = own && (message.status === "failed" || message.status === "undelivered")
    const files = (message.attachments ?? []).map((attachment) => ({ attachment, key: message.attachmentKeys?.[attachment.id] }))
    const firstImage = messageImages(message)[0]?.id
    const reactions = message.reactions?.filter((reaction) => reaction.count > 0) ?? []
    const label = [
        `${message.author}, ${time}`,
        message.replyTo && `replying to ${message.replyTo.author}: ${message.replyTo.content}`,
        message.content,
        message.edited && "edited",
        message.status === "sending" && "sending",
        ...files.map(({ key }) => key?.original_filename ?? "an attachment"),
    ]
        .filter(Boolean)
        .join(". ")

    const actions = [
        ...(onActions ? [{ name: "messageActions", label: "Message actions" }] : []),
        ...(onReply ? [{ name: "reply", label: "Reply" }] : []),
        ...(onOpenImage && firstImage ? [{ name: "openImage", label: "Open image" }] : []),
    ]

    return (
        <GestureDetector gesture={swipe.gesture}>
            <Animated.View>
                <Animated.View
                    importantForAccessibility="no-hide-descendants"
                    style={[styles.replyCue, swipe.cueStyle]}
                >
                    <View style={styles.replyCueDisc}>
                        <Reply
                            size={16}
                            color={theme.colors.chat}
                            strokeWidth={1.9}
                        />
                    </View>
                </Animated.View>
                <Animated.View style={[styles.row(first), showRetry && styles.retryCard, selected && styles.selected, swipe.rowStyle]}>
                    <View style={styles.avatarColumn}>
                        {first && (
                            <Avatar
                                name={message.author}
                                seed={message.authorAddress ?? message.author}
                                imageUrl={avatarUrl}
                                tone={own ? "neutral" : undefined}
                            />
                        )}
                    </View>
                    <View style={styles.body}>
                        <Pressable
                            accessible
                            accessibilityLabel={label}
                            accessibilityActions={actions.length > 0 ? actions : undefined}
                            onAccessibilityAction={(event) => {
                                if (event.nativeEvent.actionName === "messageActions") onActions?.(message.id)
                                if (event.nativeEvent.actionName === "reply") onReply?.(message.id)
                                if (event.nativeEvent.actionName === "openImage" && firstImage) onOpenImage?.(message.id, firstImage, null)
                            }}
                            onLongPress={onActions && (() => onActions(message.id))}
                        >
                            {message.replyTo && (
                                <View style={styles.reply}>
                                    <Reply
                                        size={12}
                                        color={theme.colors.mutedForeground}
                                        strokeWidth={1.9}
                                    />
                                    <Text style={styles.replyAuthor}>{message.replyTo.author}</Text>
                                    <Text
                                        numberOfLines={1}
                                        style={styles.replyText}
                                    >
                                        {message.replyTo.content}
                                    </Text>
                                </View>
                            )}
                            {first && (
                                <View style={styles.head}>
                                    <Text
                                        numberOfLines={1}
                                        style={own ? styles.ownAuthor : styles.author}
                                    >
                                        {message.author}
                                    </Text>
                                    <Text style={styles.time}>{time}</Text>
                                </View>
                            )}
                            {message.content !== "" && (
                                <Text style={[styles.text, undelivered && styles.undeliveredText, message.status === "sending" && styles.sending]}>
                                    {message.content}
                                    {message.edited && <Text style={styles.edited}> (edited)</Text>}
                                </Text>
                            )}
                            {files.map(({ attachment, key }) =>
                                key && isImageAttachment(attachment, key) ? (
                                    <AttachmentImage
                                        key={attachment.id}
                                        attachmentKey={key}
                                        onOpen={onOpenImage && ((frame) => onOpenImage(message.id, attachment.id, frame))}
                                        onLongPress={onActions && (() => onActions(message.id))}
                                    />
                                ) : (
                                    <View
                                        key={attachment.id}
                                        style={styles.file}
                                    >
                                        <File
                                            size={15}
                                            color={theme.colors.mutedForeground}
                                            strokeWidth={1.9}
                                        />
                                        <Text
                                            numberOfLines={1}
                                            style={styles.fileName}
                                        >
                                            {key?.original_filename ?? "Attachment"}
                                        </Text>
                                    </View>
                                )
                            )}
                        </Pressable>
                        {reactions.length > 0 && (
                            <View style={styles.reactions}>
                                {reactions.map((reaction) => (
                                    <Pressable
                                        key={reaction.emoji}
                                        accessibilityRole={onToggleReaction ? "button" : undefined}
                                        accessibilityLabel={`${reaction.emoji} ${reaction.count}${reaction.reacted ? ", yours among them" : ""}`}
                                        accessibilityHint={onToggleReaction && (reaction.reacted ? "Removes your reaction" : "Adds your reaction")}
                                        accessibilityState={onToggleReaction && { selected: reaction.reacted }}
                                        disabled={!onToggleReaction}
                                        onPress={() => onToggleReaction?.(message.id, reaction.emoji)}
                                        hitSlop={{ top: 6, bottom: 6, left: 2, right: 2 }}
                                        style={({ pressed }) => [
                                            reaction.reacted ? styles.reactionMine : styles.reaction,
                                            pressed && styles.reactionPressed,
                                        ]}
                                    >
                                        <Text style={reaction.reacted ? styles.emojiMine : styles.emoji}>{reaction.emoji}</Text>
                                        <Text style={styles.count}>{reaction.count}</Text>
                                    </Pressable>
                                ))}
                            </View>
                        )}
                        {undelivered &&
                            (showRetry ? (
                                <View
                                    accessibilityRole="alert"
                                    style={styles.delivery}
                                >
                                    <View style={styles.notDelivered}>
                                        <CircleAlert
                                            size={14}
                                            color={theme.colors.dndInk}
                                            strokeWidth={1.9}
                                        />
                                        <Text style={styles.notDeliveredText}>Not delivered</Text>
                                    </View>
                                    {!isGroup && <Text style={styles.hint}>{undeliveredHint(message)}</Text>}
                                    <Pressable
                                        accessibilityRole="button"
                                        accessibilityLabel={
                                            canResend(message) ? "Retry sending" : "Retry sending — this device doesn't have the message's text"
                                        }
                                        disabled={!canResend(message)}
                                        onPress={() => onRetry(message.id)}
                                        hitSlop={9}
                                        style={({ pressed }) => [
                                            styles.retry,
                                            pressed && styles.retryPressed,
                                            !canResend(message) && styles.disabled,
                                        ]}
                                    >
                                        <RotateCcw
                                            size={12}
                                            color={theme.colors.foreground}
                                            strokeWidth={1.9}
                                        />
                                        <Text style={styles.retryLabel}>Retry</Text>
                                    </Pressable>
                                </View>
                            ) : (
                                <Text style={styles.sentAgain}>Not delivered · Sent again</Text>
                            ))}
                    </View>
                </Animated.View>
            </Animated.View>
        </GestureDetector>
    )
})

/** The row follows a finger moving right, a reply arrow showing behind it; let go past `REPLY_AT`, it replies. */
function useSwipeToReply(messageId: string, onReply: ((messageId: string) => void) | undefined) {
    const shift = useSharedValue(0)
    const config = useMemo(
        () => ({
            enabled: onReply !== undefined,
            // Right only, and never once the finger went up or down first: the list scrolls.
            activeOffsetX: 12,
            failOffsetX: -12,
            failOffsetY: [-10, 10] as [number, number],
            onUpdate: (event: PanGestureActiveEvent) => {
                "worklet"
                const dx = Math.max(0, event.translationX)
                shift.set(dx <= REPLY_AT ? dx : REPLY_AT + (dx - REPLY_AT) * 0.3)
            },
            onDeactivate: (event: { canceled: boolean }) => {
                "worklet"
                if (!event.canceled && shift.get() >= REPLY_AT && onReply) scheduleOnRN(onReply, messageId)
            },
            onFinalize: () => {
                "worklet"
                shift.set(withSpring(0, { damping: 22, stiffness: 260, reduceMotion: ReduceMotion.System }))
            },
        }),
        [messageId, onReply, shift]
    )
    const gesture = usePanGesture(config)
    const rowStyle = useAnimatedStyle(() => ({ transform: [{ translateX: shift.get() }] }))
    const cueStyle = useAnimatedStyle(() => ({
        opacity: interpolate(shift.get(), [12, REPLY_AT], [0, 1], "clamp"),
        transform: [{ scale: shift.get() >= REPLY_AT ? 1 : interpolate(shift.get(), [12, REPLY_AT], [0.6, 0.85], "clamp") }],
    }))
    return { gesture, rowStyle, cueStyle }
}

const styles = StyleSheet.create((theme) => ({
    replyCue: {
        position: "absolute",
        top: 0,
        bottom: 0,
        left: 14,
        justifyContent: "center",
    },
    replyCueDisc: {
        width: 32,
        height: 32,
        alignItems: "center",
        justifyContent: "center",
        borderRadius: 16,
        backgroundColor: theme.colors.chatSoft,
    },
    row: (first: boolean) => ({
        flexDirection: "row",
        alignItems: "flex-start",
        gap: 12,
        paddingTop: first ? 14 : 5,
        paddingHorizontal: 16,
    }),
    retryCard: {
        marginHorizontal: 8,
        marginTop: 6,
        paddingHorizontal: 8,
        paddingBottom: 8,
        borderRadius: 14,
        backgroundColor: tint(theme.colors.dnd, 0.07),
    },
    selected: {
        backgroundColor: theme.colors.surface2,
    },
    avatarColumn: {
        width: 34,
    },
    body: {
        flex: 1,
        minWidth: 0,
    },
    reply: {
        flexDirection: "row",
        alignItems: "center",
        gap: 6,
        marginBottom: 4,
    },
    replyAuthor: {
        fontFamily: "Instrument Serif",
        fontSize: 13,
        fontWeight: "600",
        color: theme.colors.chat,
    },
    replyText: {
        flexShrink: 1,
        fontFamily: "DM Sans",
        fontSize: 12,
        color: theme.colors.mutedForeground,
    },
    head: {
        flexDirection: "row",
        alignItems: "baseline",
        gap: 8,
    },
    author: {
        flexShrink: 1,
        fontFamily: "Instrument Serif",
        fontSize: 15,
        fontWeight: "600",
        color: theme.colors.foreground,
    },
    ownAuthor: {
        flexShrink: 1,
        fontFamily: "Instrument Serif",
        fontSize: 15,
        fontWeight: "600",
        color: theme.colors.chat,
    },
    time: {
        fontFamily: "Azeret Mono",
        fontSize: 10.5,
        letterSpacing: 0.3,
        color: theme.colors.mutedForeground,
    },
    text: {
        marginTop: 3,
        fontFamily: "DM Sans",
        fontSize: 14,
        lineHeight: 21,
        color: theme.colors.foreground,
    },
    undeliveredText: {
        color: theme.colors.mutedForeground,
    },
    sending: {
        opacity: 0.5,
    },
    edited: {
        fontSize: 11,
        color: theme.colors.mutedForeground,
    },
    file: {
        alignSelf: "flex-start",
        maxWidth: "100%",
        flexDirection: "row",
        alignItems: "center",
        gap: 8,
        marginTop: 8,
        paddingVertical: 8,
        paddingHorizontal: 12,
        borderRadius: 12,
        borderWidth: 1,
        borderColor: theme.colors.border,
        backgroundColor: theme.colors.surface2,
    },
    fileName: {
        flexShrink: 1,
        fontFamily: "DM Sans",
        fontSize: 13,
        color: theme.colors.foreground,
    },
    reactions: {
        flexDirection: "row",
        flexWrap: "wrap",
        gap: 6,
        marginTop: 7,
    },
    reaction: {
        flexDirection: "row",
        alignItems: "center",
        gap: 5,
        paddingVertical: 3,
        paddingHorizontal: 9,
        borderRadius: 999,
        borderWidth: 1,
        borderColor: theme.colors.border,
        backgroundColor: theme.colors.surface2,
    },
    reactionMine: {
        flexDirection: "row",
        alignItems: "center",
        gap: 5,
        paddingVertical: 3,
        paddingHorizontal: 9,
        borderRadius: 999,
        borderWidth: 1,
        borderColor: theme.colors.chatLine,
        backgroundColor: theme.colors.chatSoft,
    },
    reactionPressed: {
        backgroundColor: theme.colors.surface3,
    },
    emoji: {
        fontSize: 12,
        color: theme.colors.mutedForeground,
    },
    emojiMine: {
        fontSize: 12,
        color: theme.colors.foreground,
    },
    count: {
        fontFamily: "Azeret Mono",
        fontSize: 10,
        fontWeight: "500",
        color: theme.colors.foreground,
    },
    delivery: {
        flexDirection: "row",
        flexWrap: "wrap",
        alignItems: "center",
        gap: 8,
        marginTop: 7,
    },
    notDelivered: {
        flexDirection: "row",
        alignItems: "center",
        gap: 6,
    },
    notDeliveredText: {
        fontFamily: "DM Sans",
        fontSize: 12,
        color: theme.colors.dndInk,
    },
    hint: {
        fontFamily: "DM Sans",
        fontSize: 11.5,
        color: theme.colors.mutedForeground,
    },
    retry: {
        height: 26,
        flexDirection: "row",
        alignItems: "center",
        gap: 6,
        paddingHorizontal: 11,
        borderRadius: 999,
        borderWidth: 1,
        borderColor: tint(theme.colors.dnd, 0.45),
        backgroundColor: tint(theme.colors.dnd, 0.14),
    },
    retryPressed: {
        backgroundColor: tint(theme.colors.dnd, 0.24),
    },
    disabled: {
        opacity: 0.5,
    },
    retryLabel: {
        fontFamily: "DM Sans",
        fontSize: 12,
        fontWeight: "500",
        color: theme.colors.foreground,
    },
    sentAgain: {
        marginTop: 7,
        fontFamily: "DM Sans",
        fontSize: 12,
        color: theme.colors.mutedForeground,
    },
}))
