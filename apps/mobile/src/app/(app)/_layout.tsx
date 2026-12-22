import { Redirect, Stack } from "expo-router"
import { type ReactNode, useEffect } from "react"
import { View } from "react-native"
import { useUnistyles } from "react-native-unistyles"
import { startAppRuntime } from "@/presentation/_libs/app-runtime"
import { publishHistoryReset } from "@/presentation/_libs/history-reset"
import { Backdrop } from "@/presentation/atoms/backdrop/backdrop"
import { useOnboardingGate } from "@/presentation/hooks/use-onboarding-gate"
import { ApprovalDoor } from "@/presentation/organisms/approval-door/approval-door"
import { PushOffer } from "@/presentation/organisms/push-offer/push-offer"
import { StartOverPrompt } from "@/presentation/organisms/start-over-prompt/start-over-prompt"
import { GateFailedPage } from "@/presentation/pages/gate-failed/gate-failed"
import { useAppStore } from "@/store/store"

export default function AppLayout() {
    const { theme } = useUnistyles()
    const signedIn = useAppStore((s) => s.accessToken !== null)
    const gate = useOnboardingGate()
    const { reset, recheck } = gate
    useEffect(() => {
        publishHistoryReset({ reset, recheck })
        return () => publishHistoryReset(null)
    }, [reset, recheck])
    const isIn = signedIn && gate.status === "in"
    useEffect(() => (isIn ? startAppRuntime() : undefined), [isIn])
    if (!signedIn) return <Redirect href="/" />
    if (gate.status === "failed") return <GateFailedPage onRetry={gate.retry} />
    // Nothing of the app shows before the device is known to be in.
    if (gate.status !== "in") return <View style={{ flex: 1 }} />
    return (
        <View style={{ flex: 1 }}>
            {/* Opaque screens, each with its own wash: one sliding in covers the one below. */}
            <Stack
                screenOptions={{
                    headerShown: false,
                    animation: "slide_from_right",
                    contentStyle: { backgroundColor: theme.colors.background },
                }}
                screenLayout={washed}
            />
            <ApprovalDoor />
            <StartOverPrompt />
            <PushOffer />
        </View>
    )
}

function washed({ children }: { children: ReactNode }) {
    return (
        <View style={{ flex: 1 }}>
            <Backdrop />
            {children}
        </View>
    )
}
