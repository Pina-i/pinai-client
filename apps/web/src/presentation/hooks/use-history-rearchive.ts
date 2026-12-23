import { useEffect, useRef } from "react"

import { getE2eePort } from "@/ioc"
import { catchArchiveUp, rearchiveDueHistory, showRearchiveInApp } from "@/presentation/_libs/history-rearchive"
import { useAppStore } from "@/store/store"

function saveWhatIsMissing(): void {
    void rearchiveDueHistory()
    void catchArchiveUp()
}

/**
 * A re-archive cut short — a reload, an instance out of reach, a device not approved yet — goes on where it stopped,
 * and what this device read before it held the words is saved.
 */
export function useHistoryRearchive(): void {
    const signedIn = useAppStore((s) => s.accessToken !== null)
    const socketUp = useAppStore((s) => s.wsStatus === "connected")
    const connects = useRef(0)

    useEffect(() => showRearchiveInApp(), [])

    useEffect(() => {
        if (!signedIn) return
        saveWhatIsMissing()
        return getE2eePort().onSavesResumable(saveWhatIsMissing)
    }, [signedIn])

    // The first connect follows the run at startup; a later one may find the instance back.
    useEffect(() => {
        if (!socketUp) return
        if (connects.current++ === 0) return
        saveWhatIsMissing()
    }, [socketUp])
}
