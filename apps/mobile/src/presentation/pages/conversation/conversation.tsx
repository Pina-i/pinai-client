import type { CachedTimelineMessage } from "@pinai/domain/ports/conversation-cache.port"
import { BellOff, ChevronLeft, Pencil, Reply, UserMinus } from "lucide-react-native"
import { useRef } from "react"
import { FlatList, Pressable, Text, View } from "react-native"
import Animated, { useAnimatedKeyboard, useAnimatedStyle } from "react-native-reanimated"
import { StyleSheet, useUnistyles } from "react-native-unistyles"
import { Avatar } from "@/presentation/atoms/avatar/avatar"
import { Button } from "@/presentation/atoms/button/button"
import { Sheet } from "@/presentation/molecules/sheet/sheet"
import { ImageViewer } from "@/presentation/organisms/image-viewer/image-viewer"
import { AttachmentSheet } from "./attachment-sheet"
import { AttachmentStrip } from "./attachment-strip"
import { Composer } from "./composer"
import { ComposerContextBar } from "./composer-context-bar"
import { useConversationViewModel } from "./conversation.viewmodel"
import { offersActions } from "./message-actions"
import { MessageActionsSheet, MessageEmojiPicker } from "./message-actions-sheet"
import { MessageRow } from "./message-row"
import { DayLine, NoticeLine } from "./timeline-line"
import type { TimelineRow } from "./timeline-rows"

/** A conversation, full width over the home, as the prototype's thread: its head, the timeline from the bottom, the composer. */
export function ConversationPage({ conversationId }: { conversationId: string }) {
    const listRef = useRef<FlatList<TimelineRow<CachedTimelineMessage>>>(null)
    const vm = useConversationViewModel(conversationId, listRef)
    const { theme, rt } = useUnistyles()
    // Edge to edge, Android resizes nothing for the keyboard: the composer is lifted by its height as it moves.
    const keyboard = useAnimatedKeyboard()
    const systemBar = rt.insets.bottom
    const lifted = useAnimatedStyle(() => ({ paddingBottom: Math.max(systemBar, keyboard.height.value) + 8 }))

    return (
        <View style={styles.screen}>
            <View style={styles.head}>
                <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Back"
                    onPress={vm.back}
                    style={({ pressed }) => [styles.iconButton, pressed && styles.pressed]}
                >
                    <ChevronLeft
                        size={22}
                        color={theme.colors.mutedForeground}
                        strokeWidth={1.9}
                    />
                </Pressable>
                {vm.name !== "" && (
                    <Avatar
                        name={vm.name}
                        seed={vm.avatarSeed}
                        imageUrl={vm.avatarUrl}
                        tone={vm.isGroup ? "sec" : undefined}
                    />
                )}
                <View style={styles.headText}>
                    <Text
                        accessibilityRole="header"
                        numberOfLines={1}
                        style={styles.name}
                    >
                        {vm.name}
                    </Text>
                    {(vm.muted || vm.headLine !== null) && (
                        <View style={styles.headLine}>
                            {vm.muted && (
                                <BellOff
                                    size={11}
                                    color={theme.colors.mutedForeground}
                                    strokeWidth={1.9}
                                />
                            )}
                            <Text
                                numberOfLines={1}
                                style={styles.fact}
                            >
                                {vm.headLine ?? "Muted"}
                            </Text>
                        </View>
                    )}
                </View>
            </View>

            {vm.rows.length > 0 ? (
                <FlatList
                    ref={listRef}
                    inverted
                    data={vm.rows}
                    keyExtractor={(row) => row.id}
                    renderItem={({ item }) => {
                        if (item.kind === "day") return <DayLine label={item.label} />
                        if (item.kind !== "message") return <NoticeLine notice={item.notice} />
                        const actions = vm.actionsOf(item.message)
                        return (
                            <MessageRow
                                message={item.message}
                                first={item.first}
                                own={item.message.authorAddress === vm.myAddress}
                                avatarUrl={(item.message.authorAddress && vm.avatars.get(item.message.authorAddress)) || null}
                                isGroup={vm.isGroup}
                                selected={vm.actions?.messageId === item.id}
                                onRetry={vm.retry}
                                onActions={offersActions(actions) ? vm.openActions : undefined}
                                onToggleReaction={actions.react ? vm.react : undefined}
                                onReply={actions.reply ? vm.startReply : undefined}
                                onOpenImage={vm.openImage}
                            />
                        )
                    }}
                    keyboardDismissMode="on-drag"
                    keyboardShouldPersistTaps="handled"
                    contentContainerStyle={styles.timeline}
                />
            ) : (
                <View style={styles.emptyState}>
                    {vm.loadFailed ? (
                        <>
                            <Text style={styles.quiet}>Couldn't load this conversation.</Text>
                            <Button
                                label="Try again"
                                variant="secondary"
                                onPress={vm.reload}
                            />
                        </>
                    ) : (
                        <Text
                            accessibilityLiveRegion="polite"
                            style={styles.quiet}
                        >
                            {vm.loading ? "Loading messages…" : vm.empty ? "No messages yet." : ""}
                        </Text>
                    )}
                </View>
            )}

            <Animated.View style={[styles.foot, lifted]}>
                {vm.loadFailed && vm.rows.length > 0 && (
                    <View style={styles.staleLine}>
                        <Text style={styles.quietSmall}>Couldn't load the newest messages.</Text>
                        <Pressable
                            accessibilityRole="button"
                            onPress={vm.reload}
                            hitSlop={14}
                        >
                            <Text style={styles.link}>Try again</Text>
                        </Pressable>
                    </View>
                )}
                {vm.unavailable ? (
                    <Text style={styles.closed}>This conversation isn't on your list any more.</Text>
                ) : vm.removed ? (
                    <View style={styles.closedRow}>
                        <UserMinus
                            size={16}
                            color={theme.colors.mutedForeground}
                            strokeWidth={1.9}
                        />
                        <Text style={styles.closedText}>You were removed from this group</Text>
                    </View>
                ) : (
                    vm.canWrite && (
                        <>
                            {!vm.editing && (
                                <AttachmentStrip
                                    draft={vm.attachments.draft}
                                    notice={vm.attachments.notice}
                                    onRemove={vm.attachments.remove}
                                    onRetry={vm.attachments.retry}
                                    onOpenSettings={vm.attachments.openSettings}
                                />
                            )}
                            {vm.editing ? (
                                <>
                                    <ComposerContextBar
                                        icon={Pencil}
                                        eyebrow="Editing"
                                        excerpt={vm.editing.excerpt}
                                        cancelLabel="Cancel edit"
                                        onCancel={vm.cancelEdit}
                                    />
                                    {vm.editing.failed && (
                                        <Text
                                            accessibilityRole="alert"
                                            accessibilityLiveRegion="polite"
                                            style={styles.editFailed}
                                        >
                                            Couldn't save your edit — try again.
                                        </Text>
                                    )}
                                </>
                            ) : (
                                vm.reply && (
                                    <ComposerContextBar
                                        icon={Reply}
                                        eyebrow={`Replying to ${vm.reply.author}`}
                                        excerpt={vm.reply.excerpt}
                                        cancelLabel="Cancel reply"
                                        onCancel={vm.cancelReply}
                                    />
                                )
                            )}
                            <Composer
                                name={vm.name}
                                draft={vm.draft}
                                onDraft={vm.setDraft}
                                onSend={vm.editing ? vm.saveEdit : vm.send}
                                canSend={vm.canSend}
                                onAttach={vm.editing ? undefined : vm.attachments.open}
                                inputRef={vm.inputRef}
                                editing={vm.editing !== null}
                            />
                        </>
                    )
                )}
            </Animated.View>

            <Sheet
                visible={vm.attachments.choosing}
                label="Attach"
                onClose={vm.attachments.close}
            >
                <AttachmentSheet
                    room={vm.attachments.room}
                    onChoose={vm.attachments.choose}
                />
            </Sheet>

            <Sheet
                visible={vm.actions !== null}
                label={vm.actions?.pickingEmoji ? "React with an emoji" : "Message actions"}
                onClose={vm.closeActions}
            >
                {vm.actions?.pickingEmoji ? (
                    <MessageEmojiPicker
                        chosen={vm.actions.chosen}
                        onPick={vm.reactFromActions}
                        onBack={vm.backToActions}
                    />
                ) : (
                    vm.actions && (
                        <MessageActionsSheet
                            reactions={vm.actions.reactions}
                            onReact={vm.reactFromActions}
                            onMoreEmojis={vm.moreEmojis}
                            onReply={vm.actions.reply ? vm.replyFromActions : undefined}
                            onEdit={vm.actions.edit ? vm.editFromActions : undefined}
                            onCopy={vm.actions.copy ? vm.copyFromActions : undefined}
                        />
                    )
                )}
            </Sheet>

            {vm.viewer && (
                <ImageViewer
                    key={vm.viewer.key}
                    message={vm.viewer}
                    onClose={vm.closeImage}
                />
            )}
        </View>
    )
}

const styles = StyleSheet.create((theme, rt) => ({
    screen: {
        flex: 1,
        paddingTop: rt.insets.top,
    },
    head: {
        flexDirection: "row",
        alignItems: "center",
        gap: 8,
        paddingTop: 6,
        paddingRight: 10,
        paddingBottom: 10,
        paddingLeft: 2,
        borderBottomWidth: 1,
        borderBottomColor: theme.colors.border,
    },
    iconButton: {
        width: 44,
        height: 44,
        alignItems: "center",
        justifyContent: "center",
        borderRadius: 22,
    },
    pressed: {
        backgroundColor: theme.colors.surface3,
    },
    headText: {
        flex: 1,
        minWidth: 0,
        gap: 2,
    },
    name: {
        fontFamily: "Instrument Serif",
        fontSize: 19,
        fontWeight: "600",
        color: theme.colors.foreground,
    },
    headLine: {
        flexDirection: "row",
        alignItems: "center",
        gap: 5,
    },
    fact: {
        flexShrink: 1,
        fontFamily: "Azeret Mono",
        fontSize: 10.5,
        letterSpacing: 0.3,
        color: theme.colors.mutedForeground,
    },
    // Drawn from the bottom, flipped: its top padding is the space above the composer.
    timeline: {
        paddingTop: 8,
        paddingBottom: 14,
    },
    emptyState: {
        flex: 1,
        justifyContent: "center",
        gap: 12,
        paddingHorizontal: 24,
    },
    quiet: {
        textAlign: "center",
        fontFamily: "DM Sans",
        fontSize: 13,
        lineHeight: 19,
        color: theme.colors.mutedForeground,
    },
    foot: {
        gap: 8,
        paddingTop: 6,
        paddingHorizontal: 12,
    },
    staleLine: {
        flexDirection: "row",
        justifyContent: "center",
        gap: 8,
    },
    quietSmall: {
        fontFamily: "DM Sans",
        fontSize: 12,
        color: theme.colors.mutedForeground,
    },
    link: {
        fontFamily: "DM Sans",
        fontSize: 12,
        fontWeight: "500",
        color: theme.colors.chat,
    },
    closed: {
        paddingVertical: 14,
        textAlign: "center",
        fontFamily: "DM Sans",
        fontSize: 13,
        color: theme.colors.mutedForeground,
    },
    closedRow: {
        flexDirection: "row",
        alignItems: "center",
        gap: 8,
        paddingVertical: 12,
        paddingHorizontal: 16,
        borderRadius: 18,
        borderWidth: 1,
        borderColor: theme.colors.borderStrong,
        backgroundColor: theme.colors.surface2,
    },
    editFailed: {
        paddingHorizontal: 14,
        fontFamily: "DM Sans",
        fontSize: 12,
        color: theme.colors.dndInk,
    },
    closedText: {
        flexShrink: 1,
        fontFamily: "DM Sans",
        fontSize: 13,
        color: theme.colors.mutedForeground,
    },
}))
