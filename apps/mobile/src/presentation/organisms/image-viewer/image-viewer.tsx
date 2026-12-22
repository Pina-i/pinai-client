import type { AttachmentBlobKey } from "@pinai/domain/models/e2ee"
import { StatusBar } from "expo-status-bar"
import { X } from "lucide-react-native"
import { Modal, Pressable, ScrollView, Text, View } from "react-native"
import { GestureDetector, GestureHandlerRootView } from "react-native-gesture-handler"
import Animated from "react-native-reanimated"
import { StyleSheet } from "react-native-unistyles"
import { Avatar } from "@/presentation/atoms/avatar/avatar"
import { useImageViewerViewModel } from "./image-viewer.viewmodel"
import type { Frame } from "./viewer-geometry"
import { ViewerPage } from "./viewer-page"

const INK = "#ffffff"
const QUIET_INK = "rgba(255,255,255,0.72)"

/** A message's images as the viewer shows them, with what the conversation shows of the message. */
export interface ViewedMessage {
    images: AttachmentBlobKey[]
    /** The image tapped. */
    startIndex: number
    /** Where it is drawn in the conversation: it grows from there. */
    origin: Frame | null
    author: { name: string; seed: string; avatarUrl: string | null; own: boolean }
    time: string
    text: string
    edited: boolean
}

interface ImageViewerProps {
    message: ViewedMessage
    /** Once it has closed: the conversation unmounts it. */
    onClose: () => void
}

/**
 * A message's images full screen, over the conversation in a window of their own: zoomed, paged through, dragged away;
 * its author, time and text around them, hidden and shown by a tap.
 */
export function ImageViewer({ message, onClose }: ImageViewerProps) {
    const vm = useImageViewerViewModel({ images: message.images, startIndex: message.startIndex, origin: message.origin, onClose })
    const { motion } = vm
    const pages = message.images.map((key, index) => ({ key, index })).filter(({ index }) => Math.abs(index - vm.index) <= 1)
    const pageActions = [
        ...(vm.index < vm.count - 1 ? [{ name: "next", label: "Next image" }] : []),
        ...(vm.index > 0 ? [{ name: "previous", label: "Previous image" }] : []),
    ]

    return (
        <Modal
            visible
            transparent
            animationType="none"
            statusBarTranslucent
            navigationBarTranslucent
            onRequestClose={vm.close}
        >
            <StatusBar style="light" />
            <GestureHandlerRootView
                accessibilityViewIsModal
                style={styles.root}
            >
                <Animated.View style={[styles.backdrop, motion.backdropStyle]} />
                <GestureDetector gesture={motion.gesture}>
                    <Animated.View
                        onLayout={vm.onLayout}
                        style={styles.stage}
                    >
                        <Animated.View style={[styles.track, motion.trackStyle]}>
                            {pages.map(({ key, index }) => (
                                <ViewerPage
                                    key={key.id}
                                    imageKey={key}
                                    index={index}
                                    viewport={vm.viewport}
                                    fitted={vm.fittedOf(key, vm.viewport)}
                                    active={index === vm.index}
                                    imageStyle={motion.imageStyle}
                                    onNaturalSize={vm.onNaturalSize}
                                    accessibilityActions={index === vm.index && pageActions.length > 0 ? pageActions : undefined}
                                    onAccessibilityAction={(event) => {
                                        if (event.nativeEvent.actionName === "next") vm.next()
                                        if (event.nativeEvent.actionName === "previous") vm.previous()
                                    }}
                                />
                            ))}
                        </Animated.View>
                    </Animated.View>
                </GestureDetector>

                <Animated.View style={[styles.top, styles.touches(vm.chromeShown), motion.chromeStyle]}>
                    <Pressable
                        accessibilityRole="button"
                        accessibilityLabel="Close"
                        onPress={vm.close}
                        style={({ pressed }) => [styles.close, pressed && styles.pressed]}
                    >
                        <X
                            size={22}
                            color={INK}
                            strokeWidth={1.9}
                        />
                    </Pressable>
                    <Avatar
                        name={message.author.name}
                        seed={message.author.seed}
                        imageUrl={message.author.avatarUrl}
                        tone={message.author.own ? "neutral" : undefined}
                    />
                    <View
                        accessible
                        style={styles.who}
                    >
                        <Text
                            numberOfLines={1}
                            style={styles.author}
                        >
                            {message.author.name}
                        </Text>
                        <Text style={styles.time}>{message.time}</Text>
                    </View>
                    {vm.count > 1 && (
                        <Text
                            accessibilityLabel={`Image ${vm.index + 1} of ${vm.count}`}
                            accessibilityLiveRegion="polite"
                            style={styles.counter}
                        >
                            {`${vm.index + 1} / ${vm.count}`}
                        </Text>
                    )}
                </Animated.View>

                {message.text !== "" && (
                    <Animated.View style={[styles.foot, styles.touches(vm.chromeShown), motion.chromeStyle]}>
                        <ScrollView
                            scrollEnabled={vm.expanded}
                            style={vm.expanded ? styles.expanded(vm.viewport.height) : undefined}
                        >
                            <Pressable
                                accessibilityRole="button"
                                accessibilityState={{ expanded: vm.expanded }}
                                accessibilityHint={vm.expanded ? "Shows less of the text" : "Shows the whole text"}
                                onPress={vm.toggleExpanded}
                            >
                                <Text
                                    numberOfLines={vm.expanded ? undefined : 4}
                                    style={styles.text}
                                >
                                    {message.text}
                                    {message.edited && <Text style={styles.edited}> (edited)</Text>}
                                </Text>
                            </Pressable>
                        </ScrollView>
                    </Animated.View>
                )}
            </GestureHandlerRootView>
        </Modal>
    )
}

const styles = StyleSheet.create((_theme, rt) => ({
    root: {
        flex: 1,
    },
    backdrop: {
        position: "absolute",
        top: 0,
        right: 0,
        bottom: 0,
        left: 0,
        backgroundColor: "#000000",
    },
    stage: {
        flex: 1,
        overflow: "hidden",
    },
    track: {
        position: "absolute",
        top: 0,
        right: 0,
        bottom: 0,
        left: 0,
    },
    // Hidden, the chrome lets a tap through to the image, which shows it again.
    touches: (shown: boolean) => ({
        pointerEvents: shown ? "box-none" : "none",
    }),
    top: {
        position: "absolute",
        top: 0,
        right: 0,
        left: 0,
        flexDirection: "row",
        alignItems: "center",
        gap: 10,
        paddingTop: rt.insets.top + 6,
        paddingRight: 16,
        paddingBottom: 10,
        paddingLeft: 4,
        backgroundColor: "rgba(0,0,0,0.55)",
    },
    close: {
        width: 44,
        height: 44,
        alignItems: "center",
        justifyContent: "center",
        borderRadius: 22,
    },
    pressed: {
        backgroundColor: "rgba(255,255,255,0.14)",
    },
    who: {
        flex: 1,
        minWidth: 0,
        gap: 2,
    },
    author: {
        fontFamily: "Instrument Serif",
        fontSize: 16,
        fontWeight: "600",
        color: INK,
    },
    time: {
        fontFamily: "Azeret Mono",
        fontSize: 10.5,
        letterSpacing: 0.3,
        color: QUIET_INK,
    },
    counter: {
        fontFamily: "Azeret Mono",
        fontSize: 12,
        letterSpacing: 0.3,
        color: INK,
    },
    foot: {
        position: "absolute",
        right: 0,
        bottom: 0,
        left: 0,
        gap: 12,
        paddingTop: 12,
        paddingHorizontal: 18,
        paddingBottom: rt.insets.bottom + 14,
        backgroundColor: "rgba(0,0,0,0.55)",
    },
    expanded: (height: number) => ({
        maxHeight: height * 0.4,
    }),
    text: {
        fontFamily: "DM Sans",
        fontSize: 14,
        lineHeight: 21,
        color: INK,
    },
    edited: {
        fontSize: 11,
        color: QUIET_INK,
    },
}))
