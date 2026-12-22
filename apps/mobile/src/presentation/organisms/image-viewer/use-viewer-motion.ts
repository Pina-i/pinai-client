import { useCallback, useMemo, useRef } from "react"
import {
    type PanGestureActiveEvent,
    type PinchGestureActiveEvent,
    type TapGestureActiveEvent,
    useExclusiveGestures,
    usePanGesture,
    usePinchGesture,
    useSimultaneousGestures,
    useTapGesture,
} from "react-native-gesture-handler"
import { Easing, ReduceMotion, useAnimatedStyle, useSharedValue, withSpring, withTiming } from "react-native-reanimated"
import { scheduleOnRN } from "react-native-worklets"
import {
    clampOffset,
    clampZoom,
    dismissProgress,
    doubleTapZoom,
    type Frame,
    isVisibleFrame,
    isZoomed,
    originZoom,
    pageAfterSwipe,
    pagerDrag,
    shouldDismiss,
    type Size,
    zoomAround,
} from "./viewer-geometry"

const MOVE = { duration: 240, easing: Easing.out(Easing.cubic), reduceMotion: ReduceMotion.System }
const FADE = { duration: 180, reduceMotion: ReduceMotion.System }
const SPRING_BACK = { damping: 22, stiffness: 260, reduceMotion: ReduceMotion.System }

// What a one- or two-finger drag is doing, decided as it starts.
type Mode = "idle" | "zoom" | "page" | "dismiss" | "none"

interface ViewerMotionOptions {
    count: number
    startIndex: number
    /** The page a swipe settled on. */
    onIndex: (index: number) => void
    onTap: () => void
    /** A drag let go far enough, or flicked: the viewer should close. */
    onDismiss: () => void
}

/**
 * The viewer's gestures and animations, on the UI thread: pinch, double tap and pan to zoom the image on screen, a
 * horizontal swipe between the message's images, a vertical one to close, the image growing from its place in the
 * conversation and shrinking back to it.
 */
export function useViewerMotion({ count, startIndex, onIndex, onTap, onDismiss }: ViewerMotionOptions) {
    const viewport = useSharedValue<Size>({ width: 1, height: 1 })
    // The image on screen as laid out unzoomed: the viewport until its size is known.
    const content = useSharedValue<Size>({ width: 1, height: 1 })
    const index = useSharedValue(startIndex)
    const track = useSharedValue(0)
    const scale = useSharedValue(1)
    const x = useSharedValue(0)
    const y = useSharedValue(0)
    const dragX = useSharedValue(0)
    const dragY = useSharedValue(0)
    const shown = useSharedValue(0)
    const grows = useSharedValue(false)
    const originScale = useSharedValue(1)
    const originX = useSharedValue(0)
    const originY = useSharedValue(0)
    const chrome = useSharedValue(1)
    const mode = useSharedValue<Mode>("idle")
    const pinching = useSharedValue(false)
    const focal = useSharedValue({ x: 0, y: 0 })
    const closing = useSharedValue(false)
    const opened = useRef(false)

    const fromOrigin = useCallback(
        (origin: Frame | null, fitted: Size | null, at: Size): boolean => {
            const growing = fitted !== null && isVisibleFrame(origin, at)
            grows.set(growing)
            if (growing) {
                const start = originZoom(origin, fitted, at)
                originScale.set(start.scale)
                originX.set(start.x)
                originY.set(start.y)
            }
            return growing
        },
        [grows, originScale, originX, originY]
    )

    /** The viewport laid out; the first time, the image grows from `origin` (or fades in without one). */
    const layout = useCallback(
        (at: Size, origin: Frame | null, fitted: Size | null) => {
            viewport.set(at)
            track.set(-index.get() * at.width)
            if (opened.current) return
            opened.current = true
            fromOrigin(origin, fitted, at)
            shown.set(withTiming(1, MOVE))
        },
        [viewport, track, index, fromOrigin, shown]
    )

    const setContent = useCallback((size: Size) => content.set(size), [content])

    /** Back to its place in the conversation when it is still on screen, else a fade; `onClosed` once done. */
    const close = useCallback(
        (origin: Frame | null, fitted: Size | null, onClosed: () => void) => {
            closing.set(true)
            const growing = fromOrigin(origin, fitted, viewport.get())
            scale.set(withTiming(1, MOVE))
            x.set(withTiming(0, MOVE))
            y.set(withTiming(0, MOVE))
            if (growing) {
                dragX.set(withTiming(0, MOVE))
                dragY.set(withTiming(0, MOVE))
            }
            shown.set(
                withTiming(0, MOVE, () => {
                    "worklet"
                    scheduleOnRN(onClosed)
                })
            )
        },
        [closing, fromOrigin, viewport, scale, x, y, dragX, dragY, shown]
    )

    const goTo = useCallback(
        (to: number) => {
            scale.set(1)
            x.set(0)
            y.set(0)
            index.set(to)
            track.set(withTiming(-to * viewport.get().width, MOVE))
        },
        [scale, x, y, index, track, viewport]
    )

    const showChrome = useCallback((on: boolean) => chrome.set(withTiming(on ? 1 : 0, FADE)), [chrome])

    const pinchConfig = useMemo(
        () => ({
            onActivate: (event: PinchGestureActiveEvent) => {
                "worklet"
                if (closing.get() || mode.get() === "page" || mode.get() === "dismiss") return
                const at = viewport.get()
                pinching.set(true)
                mode.set("zoom")
                focal.set({ x: event.focalX - at.width / 2, y: event.focalY - at.height / 2 })
            },
            onUpdate: (event: PinchGestureActiveEvent) => {
                "worklet"
                if (!pinching.get()) return
                const at = viewport.get()
                const to = { x: event.focalX - at.width / 2, y: event.focalY - at.height / 2 }
                const from = { scale: scale.get(), x: x.get(), y: y.get() }
                const next = clampZoom(zoomAround(from, from.scale * event.scaleChange, focal.get(), to), content.get(), at)
                scale.set(next.scale)
                x.set(next.x)
                y.set(next.y)
                focal.set(to)
            },
            onFinalize: () => {
                "worklet"
                pinching.set(false)
            },
        }),
        [closing, mode, viewport, pinching, focal, scale, x, y, content]
    )

    const panConfig = useMemo(
        () => ({
            maxPointers: 2,
            onActivate: (event: PanGestureActiveEvent) => {
                "worklet"
                if (closing.get()) mode.set("none")
                else if (pinching.get() || isZoomed(scale.get())) mode.set("zoom")
                else if (Math.abs(event.translationX) > Math.abs(event.translationY)) mode.set(count > 1 ? "page" : "none")
                else mode.set("dismiss")
            },
            onUpdate: (event: PanGestureActiveEvent) => {
                "worklet"
                const at = viewport.get()
                const now = mode.get()
                if (now === "zoom") {
                    // A pinch moves the image by its focal point: the fingers' own movement isn't counted twice.
                    if (pinching.get()) return
                    const size = content.get()
                    x.set(clampOffset(x.get() + event.changeX, scale.get(), size.width, at.width))
                    y.set(clampOffset(y.get() + event.changeY, scale.get(), size.height, at.height))
                } else if (now === "page") {
                    const page = index.get()
                    track.set(-page * at.width + pagerDrag(page, count, event.translationX))
                } else if (now === "dismiss") {
                    dragX.set(event.translationX)
                    dragY.set(event.translationY)
                }
            },
            onDeactivate: (event: PanGestureActiveEvent & { canceled: boolean }) => {
                "worklet"
                const at = viewport.get()
                const now = mode.get()
                if (now === "page") {
                    const from = index.get()
                    const to = event.canceled ? from : pageAfterSwipe(from, count, event.translationX, event.velocityX, at.width)
                    index.set(to)
                    track.set(withTiming(-to * at.width, MOVE))
                    if (to !== from) scheduleOnRN(onIndex, to)
                } else if (now === "dismiss") {
                    if (!event.canceled && shouldDismiss(event.translationY, event.velocityY, at)) {
                        scheduleOnRN(onDismiss)
                    } else {
                        dragX.set(withSpring(0, SPRING_BACK))
                        dragY.set(withSpring(0, SPRING_BACK))
                    }
                }
            },
            onFinalize: () => {
                "worklet"
                mode.set(pinching.get() ? "zoom" : "idle")
            },
        }),
        [closing, mode, pinching, scale, count, viewport, content, x, y, index, track, dragX, dragY, onIndex, onDismiss]
    )

    const doubleTapConfig = useMemo(
        () => ({
            numberOfTaps: 2,
            // Shorter than the default half second: a single tap waits this long for a second one.
            maxDelay: 250,
            onActivate: (event: TapGestureActiveEvent) => {
                "worklet"
                if (closing.get()) return
                const at = viewport.get()
                const point = { x: event.x - at.width / 2, y: event.y - at.height / 2 }
                const next = doubleTapZoom({ scale: scale.get(), x: x.get(), y: y.get() }, point, content.get(), at)
                scale.set(withTiming(next.scale, MOVE))
                x.set(withTiming(next.x, MOVE))
                y.set(withTiming(next.y, MOVE))
            },
        }),
        [closing, viewport, scale, x, y, content]
    )

    const tapConfig = useMemo(
        () => ({
            onActivate: () => {
                "worklet"
                if (!closing.get()) scheduleOnRN(onTap)
            },
        }),
        [closing, onTap]
    )

    const pinch = usePinchGesture(pinchConfig)
    const pan = usePanGesture(panConfig)
    const doubleTap = useTapGesture(doubleTapConfig)
    const tap = useTapGesture(tapConfig)
    // A single tap waits for the second one not to come.
    const taps = useExclusiveGestures(doubleTap, tap)
    const gesture = useSimultaneousGestures(pinch, pan, taps)

    const backdropStyle = useAnimatedStyle(() => ({
        opacity: shown.get() * (1 - dismissProgress(dragX.get(), dragY.get(), viewport.get())),
    }))
    const chromeStyle = useAnimatedStyle(() => ({
        opacity: shown.get() * chrome.get() * (1 - dismissProgress(dragX.get(), dragY.get(), viewport.get())),
    }))
    const trackStyle = useAnimatedStyle(() => ({ transform: [{ translateX: track.get() }] }))
    // The page on screen only: from its place in the conversation, dragged to close, then zoomed.
    const imageStyle = useAnimatedStyle(() => {
        const p = shown.get()
        const growing = grows.get()
        return {
            opacity: growing ? 1 : p,
            transform: [
                { translateX: dragX.get() + (growing ? originX.get() * (1 - p) : 0) },
                { translateY: dragY.get() + (growing ? originY.get() * (1 - p) : 0) },
                { scale: growing ? originScale.get() + (1 - originScale.get()) * p : 1 },
                { translateX: x.get() },
                { translateY: y.get() },
                { scale: scale.get() },
            ],
        }
    })

    return { gesture, layout, setContent, close, goTo, showChrome, backdropStyle, chromeStyle, trackStyle, imageStyle }
}
