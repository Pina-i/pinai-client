import type { AttachmentBlobKey } from "@pinai/domain/models/e2ee"
import { imagePreviewOf } from "@pinai/domain/models/image-preview"
import { useCallback, useEffect, useRef, useState } from "react"
import { AccessibilityInfo, type LayoutChangeEvent, useWindowDimensions } from "react-native"
import { measureAttachmentImage } from "@/presentation/molecules/attachment-image/on-screen-images"
import { useImageExport } from "./use-image-export"
import { useViewerMotion } from "./use-viewer-motion"
import { containSize, type Frame, type Size } from "./viewer-geometry"

interface ImageViewerOptions {
    images: AttachmentBlobKey[]
    startIndex: number
    origin: Frame | null
    onClose: () => void
}

// The conversation draws an image without its key's size in a fixed frame, of other proportions: that one fades.
function growsFrom(key: AttachmentBlobKey, box: Size): Size | null {
    const preview = imagePreviewOf(key)
    return preview ? containSize(preview, box) : null
}

/** The viewer's state: the image on screen, the chrome shown or not, the text expanded or not, saving or sharing, closing it. */
export function useImageViewerViewModel({ images, startIndex, origin, onClose }: ImageViewerOptions) {
    const screen = useWindowDimensions()
    const [viewport, setViewport] = useState<Size>({ width: screen.width, height: screen.height })
    const [index, setIndex] = useState(startIndex)
    const [chromeShown, setChromeShown] = useState(true)
    const [expanded, setExpanded] = useState(false)
    // The size of an image whose key didn't give it, once it has loaded.
    const [naturals, setNaturals] = useState<Readonly<Record<string, Size>>>({})
    const closing = useRef(false)
    const closeRef = useRef<() => void>(() => undefined)
    const count = images.length
    const at = Math.min(index, count - 1)
    const current = images[at]
    const exporting = useImageExport(current)

    const fittedOf = useCallback(
        (key: AttachmentBlobKey, box: Size): Size | null => {
            const natural = imagePreviewOf(key) ?? naturals[key.id]
            return natural ? containSize(natural, box) : null
        },
        [naturals]
    )

    const toggleChrome = useCallback(() => setChromeShown((shown) => !shown), [])
    const dismiss = useCallback(() => closeRef.current(), [])
    const motion = useViewerMotion({ count, startIndex, onIndex: setIndex, onTap: toggleChrome, onDismiss: dismiss })
    const { layout, setContent, showChrome, goTo, close: closeMotion } = motion

    const close = useCallback(() => {
        if (closing.current || !current) return
        closing.current = true
        const fitted = growsFrom(current, viewport)
        void measureAttachmentImage(current.id).then((frame) => closeMotion(frame, fitted, onClose))
    }, [current, viewport, closeMotion, onClose])
    useEffect(() => {
        closeRef.current = close
    }, [close])

    const onLayout = useCallback(
        (event: LayoutChangeEvent) => {
            const { width, height } = event.nativeEvent.layout
            const size = { width, height }
            setViewport(size)
            layout(size, origin, images[startIndex] ? growsFrom(images[startIndex], size) : null)
        },
        [layout, origin, images, startIndex]
    )

    useEffect(() => {
        if (current) setContent(fittedOf(current, viewport) ?? viewport)
    }, [current, fittedOf, viewport, setContent])
    useEffect(() => {
        showChrome(chromeShown)
    }, [chromeShown, showChrome])
    useEffect(() => {
        AccessibilityInfo.announceForAccessibility(count > 1 ? `Image viewer, ${startIndex + 1} of ${count}` : "Image viewer")
    }, [count, startIndex])

    const onNaturalSize = useCallback((id: string, size: Size) => {
        setNaturals((known) => (known[id] ? known : { ...known, [id]: size }))
    }, [])

    const step = useCallback(
        (by: number) => {
            const to = Math.min(count - 1, Math.max(0, at + by))
            if (to === at) return
            setIndex(to)
            goTo(to)
        },
        [count, at, goTo]
    )

    return {
        index: at,
        count,
        current,
        viewport,
        fittedOf,
        onLayout,
        onNaturalSize,
        chromeShown,
        expanded,
        toggleExpanded: () => setExpanded((open) => !open),
        next: () => step(1),
        previous: () => step(-1),
        close,
        motion,
        exporting,
    }
}
