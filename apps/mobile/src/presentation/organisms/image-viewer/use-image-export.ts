import type { AttachmentBlobKey } from "@pinai/domain/models/e2ee"
import { useCallback, useEffect, useRef, useState } from "react"
import { AccessibilityInfo, Linking } from "react-native"
import { imageExport } from "@/ioc"
import { dataUriBytes } from "@/presentation/_libs/data-uri"
import { useAttachmentImage } from "@/presentation/hooks/use-attachment-image"
import { exportName, saveNotice, shareNotice, type ExportNotice } from "./viewer-export"

const FLEETING_MS = 2000

export type ExportAction = "save" | "share"

/** Save and Share for the image on screen, from the plaintext the conversation holds: one at a time, once it has loaded. */
export function useImageExport(current: AttachmentBlobKey | undefined) {
    const { uri } = useAttachmentImage(current)
    const [working, setWorking] = useState<ExportAction | null>(null)
    const [notice, setNotice] = useState<ExportNotice | null>(null)
    const busy = useRef(false)

    useEffect(() => {
        if (!notice?.fleeting) return
        const timer = setTimeout(() => setNotice(null), FLEETING_MS)
        return () => clearTimeout(timer)
    }, [notice])

    const run = useCallback(
        async (action: ExportAction) => {
            if (!current || !uri || busy.current) return
            busy.current = true
            setWorking(action)
            setNotice(null)
            let told: ExportNotice | null
            try {
                const image = { bytes: dataUriBytes(uri), name: exportName(current, new Date()), mimeType: current.mime_type }
                told = action === "save" ? saveNotice(await imageExport.save(image)) : shareNotice(await imageExport.share(image))
            } catch {
                told = action === "save" ? saveNotice({ kind: "failed" }) : shareNotice({ kind: "failed" })
            } finally {
                busy.current = false
                setWorking(null)
            }
            setNotice(told)
            if (told) AccessibilityInfo.announceForAccessibility(told.text)
        },
        [current, uri]
    )

    return {
        ready: uri !== null && working === null,
        working,
        notice,
        save: () => void run("save"),
        share: () => void run("share"),
        openSettings: () => void Linking.openSettings(),
    }
}
