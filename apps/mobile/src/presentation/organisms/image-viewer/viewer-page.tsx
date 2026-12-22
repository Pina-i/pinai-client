import type { AttachmentBlobKey } from "@pinai/domain/models/e2ee"
import { imagePreviewOf } from "@pinai/domain/models/image-preview"
import { Image, type ImageLoadEventData } from "expo-image"
import { useState } from "react"
import { type AccessibilityActionEvent, type StyleProp, Text, View, type ViewStyle } from "react-native"
import Animated, { type AnimatedStyle } from "react-native-reanimated"
import { StyleSheet } from "react-native-unistyles"
import { useAttachmentImage } from "@/presentation/hooks/use-attachment-image"
import type { Size } from "./viewer-geometry"

interface ViewerPageProps {
    imageKey: AttachmentBlobKey
    /** Its place in the message: the page sits that many viewports along. */
    index: number
    viewport: Size
    /** Its size shown whole, `null` until known. */
    fitted: Size | null
    /** The page on screen: zoomed, dragged and grown by `imageStyle`. */
    active: boolean
    imageStyle: StyleProp<AnimatedStyle<StyleProp<ViewStyle>>>
    onNaturalSize: (id: string, size: Size) => void
    accessibilityActions?: { name: string; label: string }[]
    onAccessibilityAction?: (event: AccessibilityActionEvent) => void
}

/** One of the message's images, whole, from the conversation's cache: its blurhash until it has loaded, a GIF animated. */
export function ViewerPage({
    imageKey,
    index,
    viewport,
    fitted,
    active,
    imageStyle,
    onNaturalSize,
    accessibilityActions,
    onAccessibilityAction,
}: ViewerPageProps) {
    const { uri, failed } = useAttachmentImage(imageKey)
    const [loaded, setLoaded] = useState(false)
    const preview = imagePreviewOf(imageKey)
    const box = fitted ?? viewport

    const onLoad = (event: ImageLoadEventData) => {
        setLoaded(true)
        onNaturalSize(imageKey.id, { width: event.source.width, height: event.source.height })
    }

    return (
        <View
            accessible={active}
            importantForAccessibility={active ? "yes" : "no-hide-descendants"}
            accessibilityRole="image"
            accessibilityLabel={failed ? `${imageKey.original_filename}, couldn't be loaded` : imageKey.original_filename}
            accessibilityActions={accessibilityActions}
            onAccessibilityAction={onAccessibilityAction}
            style={[styles.page, { left: index * viewport.width, width: viewport.width, height: viewport.height }]}
        >
            <Animated.View style={[{ width: box.width, height: box.height }, active && imageStyle]}>
                {preview?.blurhash && !loaded && (
                    <Image
                        source={{ blurhash: preview.blurhash, width: 16, height: 16 }}
                        cachePolicy="memory"
                        style={styles.fill}
                    />
                )}
                {uri && (
                    <Image
                        source={{ uri, cacheKey: imageKey.id }}
                        cachePolicy="memory"
                        contentFit="contain"
                        onLoad={onLoad}
                        style={styles.fill}
                    />
                )}
            </Animated.View>
            {failed && <Text style={styles.failed}>This image couldn't be loaded</Text>}
        </View>
    )
}

const styles = StyleSheet.create({
    page: {
        position: "absolute",
        top: 0,
        alignItems: "center",
        justifyContent: "center",
    },
    fill: {
        position: "absolute",
        top: 0,
        right: 0,
        bottom: 0,
        left: 0,
    },
    failed: {
        position: "absolute",
        paddingHorizontal: 24,
        textAlign: "center",
        fontFamily: "Azeret Mono",
        fontSize: 11,
        color: "rgba(255,255,255,0.72)",
    },
})
