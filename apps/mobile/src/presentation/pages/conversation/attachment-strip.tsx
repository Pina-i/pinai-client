import type { DraftAttachment } from "@pinai/domain/models/attachment-draft"
import { formatBytes } from "@pinai/domain/models/file"
import { Image } from "expo-image"
import { FileText, RotateCw, X } from "lucide-react-native"
import { ActivityIndicator, Pressable, ScrollView, Text, View } from "react-native"
import { StyleSheet, useUnistyles } from "react-native-unistyles"
import type { PickedItem } from "@/ioc"
import { noticeLines, offersSettings, tileLabel, tileState, tileStatusText, type AttachNotice, type TileState } from "./composer-attachments"

interface AttachmentStripProps {
    draft: readonly DraftAttachment<PickedItem>[]
    notice: AttachNotice | null
    onRemove: (localId: string) => void
    onRetry: (localId: string) => void
    onOpenSettings: () => void
}

/** Above the composer, what the next send carries, each uploading as soon as it was picked; and what a pick refused. */
export function AttachmentStrip({ draft, notice, onRemove, onRetry, onOpenSettings }: AttachmentStripProps) {
    if (draft.length === 0 && !notice) return null
    return (
        <View style={styles.strip}>
            {draft.length > 0 && (
                <ScrollView
                    horizontal
                    showsHorizontalScrollIndicator={false}
                    keyboardShouldPersistTaps="handled"
                    contentContainerStyle={styles.tiles}
                >
                    {draft.map((entry) => (
                        <Tile
                            key={entry.localId}
                            entry={entry}
                            onRemove={onRemove}
                            onRetry={onRetry}
                        />
                    ))}
                </ScrollView>
            )}
            {notice && (
                <View
                    accessibilityLiveRegion="polite"
                    style={styles.notice}
                >
                    {noticeLines(notice).map((line) => (
                        <Text
                            key={line}
                            accessibilityRole="alert"
                            style={styles.noticeText}
                        >
                            {line}
                        </Text>
                    ))}
                    {offersSettings(notice) && (
                        <Pressable
                            accessibilityRole="button"
                            onPress={onOpenSettings}
                            hitSlop={14}
                        >
                            <Text style={styles.link}>Open settings</Text>
                        </Pressable>
                    )}
                </View>
            )}
        </View>
    )
}

interface TileProps {
    entry: DraftAttachment<PickedItem>
    onRemove: (localId: string) => void
    onRetry: (localId: string) => void
}

function Tile({ entry, onRemove, onRetry }: TileProps) {
    const { theme } = useUnistyles()
    const { file, localId } = entry
    const state = tileState(entry.stage)
    const failed = state.kind === "failed"
    const photo = file.kind === "photo"

    const body = photo ? (
        <>
            <Image
                source={{ uri: file.uri }}
                cachePolicy="memory"
                contentFit="cover"
                style={styles.fill}
            />
            {state.kind !== "ready" && (
                <View style={[styles.fill, styles.scrim]}>
                    {state.kind === "preparing" && <ActivityIndicator color="#fff" />}
                    {failed && (
                        <>
                            <RotateCw
                                size={18}
                                color="#fff"
                                strokeWidth={2}
                            />
                            <Text style={styles.retryOnPhoto}>Retry</Text>
                        </>
                    )}
                </View>
            )}
        </>
    ) : (
        <>
            <View style={styles.fileIcon}>
                <FileText
                    size={18}
                    color={theme.colors.mutedForeground}
                    strokeWidth={1.9}
                />
            </View>
            <View style={styles.fileText}>
                <Text
                    numberOfLines={1}
                    style={styles.fileName}
                >
                    {file.name}
                </Text>
                <View style={styles.fileLine}>
                    {state.kind === "preparing" && (
                        <ActivityIndicator
                            size="small"
                            color={theme.colors.mutedForeground}
                        />
                    )}
                    <Text
                        numberOfLines={1}
                        style={[styles.fileDetail, failed && styles.failedText]}
                    >
                        {failed ? "Couldn't upload · Retry" : (tileStatusText(state) ?? formatBytes(file.size))}
                    </Text>
                </View>
            </View>
        </>
    )

    return (
        <View style={styles.tileSlot}>
            {failed ? (
                <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`Retry ${file.name}`}
                    accessibilityHint={tileLabel(file, state)}
                    onPress={() => onRetry(localId)}
                    style={({ pressed }) => [photo ? styles.photoTile : styles.fileTile, styles.failedTile, pressed && styles.pressed]}
                >
                    {body}
                </Pressable>
            ) : (
                <View
                    accessible
                    accessibilityLabel={tileLabel(file, state)}
                    accessibilityValue={state.kind === "uploading" ? { min: 0, max: 100, now: state.percent } : undefined}
                    style={photo ? styles.photoTile : styles.fileTile}
                >
                    {body}
                    {state.kind === "uploading" && <ProgressBar state={state} />}
                </View>
            )}
            <Pressable
                accessibilityRole="button"
                accessibilityLabel={`Remove ${file.name}`}
                onPress={() => onRemove(localId)}
                hitSlop={11}
                style={({ pressed }) => [styles.remove, pressed && styles.removePressed]}
            >
                <X
                    size={13}
                    color="#fff"
                    strokeWidth={2.4}
                />
            </Pressable>
        </View>
    )
}

function ProgressBar({ state }: { state: Extract<TileState, { kind: "uploading" }> }) {
    return (
        <View style={styles.track}>
            <View style={[styles.bar, { width: `${state.percent}%` }]} />
        </View>
    )
}

const TILE = 68

const styles = StyleSheet.create((theme) => ({
    strip: {
        gap: 6,
    },
    tiles: {
        gap: 2,
    },
    // The slot leaves room for ✕ over the tile's corner, which a horizontal ScrollView would otherwise clip.
    tileSlot: {
        paddingTop: 6,
        paddingRight: 6,
    },
    photoTile: {
        width: TILE,
        height: TILE,
        overflow: "hidden",
        borderRadius: 14,
        borderWidth: 1,
        borderColor: theme.colors.border,
        backgroundColor: theme.colors.surface2,
    },
    fileTile: {
        width: 184,
        height: TILE,
        flexDirection: "row",
        alignItems: "center",
        gap: 10,
        overflow: "hidden",
        paddingLeft: 10,
        paddingRight: 18,
        borderRadius: 14,
        borderWidth: 1,
        borderColor: theme.colors.border,
        backgroundColor: theme.colors.surface2,
    },
    failedTile: {
        borderColor: theme.colors.dndInk,
    },
    pressed: {
        opacity: 0.8,
    },
    fill: {
        position: "absolute",
        top: 0,
        right: 0,
        bottom: 0,
        left: 0,
    },
    scrim: {
        alignItems: "center",
        justifyContent: "center",
        gap: 2,
        backgroundColor: "rgba(0,0,0,0.45)",
    },
    retryOnPhoto: {
        fontFamily: "DM Sans",
        fontSize: 11,
        fontWeight: "500",
        color: "#fff",
    },
    fileIcon: {
        width: 36,
        height: 36,
        alignItems: "center",
        justifyContent: "center",
        borderRadius: 10,
        backgroundColor: theme.colors.surface3,
    },
    fileText: {
        flex: 1,
        minWidth: 0,
        gap: 3,
    },
    fileName: {
        fontFamily: "DM Sans",
        fontSize: 13,
        fontWeight: "500",
        color: theme.colors.foreground,
    },
    fileLine: {
        flexDirection: "row",
        alignItems: "center",
        gap: 6,
    },
    fileDetail: {
        flexShrink: 1,
        fontFamily: "Azeret Mono",
        fontSize: 10.5,
        color: theme.colors.mutedForeground,
    },
    failedText: {
        color: theme.colors.dndInk,
    },
    track: {
        position: "absolute",
        right: 0,
        bottom: 0,
        left: 0,
        height: 4,
        backgroundColor: theme.colors.surface3,
    },
    bar: {
        height: 4,
        backgroundColor: theme.colors.chat,
    },
    remove: {
        position: "absolute",
        top: 0,
        right: 0,
        width: 22,
        height: 22,
        alignItems: "center",
        justifyContent: "center",
        borderRadius: 11,
        backgroundColor: "rgba(0,0,0,0.6)",
    },
    removePressed: {
        backgroundColor: "rgba(0,0,0,0.8)",
    },
    notice: {
        alignItems: "flex-start",
        gap: 4,
        paddingHorizontal: 14,
    },
    noticeText: {
        fontFamily: "DM Sans",
        fontSize: 12,
        color: theme.colors.dndInk,
    },
    link: {
        fontFamily: "DM Sans",
        fontSize: 12,
        fontWeight: "500",
        color: theme.colors.chat,
    },
}))
