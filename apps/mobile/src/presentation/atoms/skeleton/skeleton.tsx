import { useEffect } from "react"
import type { StyleProp, ViewStyle } from "react-native"
import Animated, { cancelAnimation, Easing, useAnimatedStyle, useSharedValue, withRepeat, withTiming } from "react-native-reanimated"
import { StyleSheet } from "react-native-unistyles"
import { useReduceMotion } from "@/presentation/hooks/use-reduce-motion"

/** The shape of something still loading, pulsing unless motion is reduced. Sized by its caller. */
export function Skeleton({ style }: { style: StyleProp<ViewStyle> }) {
    const reduceMotion = useReduceMotion()
    const opacity = useSharedValue(1)
    useEffect(() => {
        if (reduceMotion) return
        opacity.set(withRepeat(withTiming(0.35, { duration: 800, easing: Easing.inOut(Easing.ease) }), -1, true))
        return () => {
            cancelAnimation(opacity)
            opacity.set(1)
        }
    }, [opacity, reduceMotion])
    const pulse = useAnimatedStyle(() => ({ opacity: opacity.get() }))

    return (
        <Animated.View
            importantForAccessibility="no-hide-descendants"
            style={[styles.shape, style, pulse]}
        />
    )
}

const styles = StyleSheet.create((theme) => ({
    shape: {
        borderRadius: 999,
        backgroundColor: theme.colors.surface3,
    },
}))
