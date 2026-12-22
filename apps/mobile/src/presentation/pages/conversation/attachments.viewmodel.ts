import { canSend, draftToSend, refusalLines } from "@pinai/domain/models/attachment-draft"
import { AttachmentUploads } from "@pinai/domain/usecases/dm/attachment-uploads.usecase"
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react"
import { AccessibilityInfo, Keyboard, Linking } from "react-native"
import { attachmentPicking, getAttachmentCryptoPort, getAttachmentUploadPort, type CameraOutcome, type PickedItem } from "@/ioc"
import { attachmentImages } from "@/presentation/_libs/attachment-images"
import { warnE2ee } from "@/presentation/_libs/warn-e2ee"
import { AFTER_SHEET_MS } from "@/presentation/molecules/sheet/sheet"
import { useAppStore } from "@/store/store"
import { roomLeft, worthSeeding, type AttachNotice, type AttachSource } from "./composer-attachments"

interface Plaintext {
    bytes: Uint8Array
    type: string
}

function uploadSession() {
    const { idpUrl, accessToken } = useAppStore.getState()
    return idpUrl && accessToken ? { idpUrl, accessToken } : null
}

/**
 * The composer's attachments: the sheet choosing a source, each pick uploaded at once through the domain's
 * `AttachmentUploads`, what an add refused said under the strip. The picked files are deleted once the draft lets them go
 * — removed, sent, or the page gone —, never before: Retry reads them again.
 */
export function useComposerAttachments() {
    const [{ uploads, plaintexts }] = useState(() => {
        // A photo's plaintext as read for its upload, until it is sent: its own message then shows it without opening it.
        const plaintexts = new Map<PickedItem, Plaintext>()
        const uploads: AttachmentUploads<PickedItem> = new AttachmentUploads<PickedItem>({
            dm: getAttachmentUploadPort(),
            attachmentCrypto: getAttachmentCryptoPort(),
            read: async (item) => {
                const read = await attachmentPicking.read(item)
                const held = uploads.snapshot().some((entry) => entry.file === item)
                if (held && worthSeeding(item.kind, read)) plaintexts.set(item, { bytes: read.bytes, type: read.mimeType })
                return read
            },
            session: uploadSession,
            newId: () => crypto.randomUUID(),
            failed: (file) => AccessibilityInfo.announceForAccessibility(`${file.name} couldn't be uploaded`),
        })
        return { uploads, plaintexts }
    })
    const draft = useSyncExternalStore(uploads.subscribe, uploads.snapshot)
    const [choosing, setChoosing] = useState(false)
    const [notice, setNotice] = useState<AttachNotice | null>(null)
    const live = useRef(true)
    const pickTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)

    useEffect(() => {
        live.current = true
        return () => {
            live.current = false
            clearTimeout(pickTimer.current)
            const left = uploads.snapshot()
            uploads.clear()
            plaintexts.clear()
            attachmentPicking.discard(left.map((entry) => entry.file))
        }
    }, [uploads, plaintexts])

    const add = useCallback(
        (items: PickedItem[]) => {
            const outcome = uploads.add(items)
            if (outcome === "signed-out") {
                attachmentPicking.discard(items)
                setNotice({ kind: "lines", lines: ["Not signed in."] })
                return
            }
            attachmentPicking.discard(outcome.refused.map((refusal) => refusal.file))
            const lines = refusalLines(outcome)
            setNotice(lines.length > 0 ? { kind: "lines", lines } : null)
        },
        [uploads]
    )

    const pick = useCallback(
        async (source: AttachSource) => {
            const room = roomLeft(uploads.snapshot())
            if (room < 1) return
            let outcome: CameraOutcome
            try {
                if (source === "photos") outcome = await attachmentPicking.pickPhotos(room)
                else if (source === "camera") outcome = await attachmentPicking.takePhoto()
                else outcome = await attachmentPicking.pickFile()
            } catch (error) {
                warnE2ee(`opening the ${source} picker`, error)
                if (live.current) setNotice({ kind: "picker-failed", source })
                return
            }
            if (outcome.kind === "cancelled") return
            if (outcome.kind === "camera-refused") {
                if (live.current) setNotice({ kind: "camera-off", canAskAgain: outcome.canAskAgain })
                return
            }
            if (live.current) add(outcome.items)
            else attachmentPicking.discard(outcome.items)
        },
        [uploads, add]
    )

    const open = useCallback(() => {
        Keyboard.dismiss()
        setNotice(null)
        setChoosing(true)
    }, [])
    const close = useCallback(() => setChoosing(false), [])
    const choose = useCallback(
        (source: AttachSource) => {
            setChoosing(false)
            clearTimeout(pickTimer.current)
            pickTimer.current = setTimeout(() => void pick(source), AFTER_SHEET_MS)
        },
        [pick]
    )

    const remove = useCallback(
        (localId: string) => {
            const entry = uploads.snapshot().find((a) => a.localId === localId)
            uploads.cancel(localId)
            if (entry) {
                plaintexts.delete(entry.file)
                attachmentPicking.discard([entry.file])
            }
            setNotice(null)
        },
        [uploads, plaintexts]
    )
    const retry = useCallback(
        (localId: string) => {
            uploads.retry(localId)
            setNotice(null)
        },
        [uploads]
    )

    /** What the send carries, its photos put in the image cache; the strip emptied and its files let go. */
    const take = useCallback(() => {
        const sent = uploads.snapshot()
        for (const { file, stage } of sent) {
            const plaintext = plaintexts.get(file)
            if (stage.kind === "ready" && plaintext) attachmentImages.put(stage.key.id, plaintext.bytes, plaintext.type)
        }
        const carried = draftToSend(sent)
        uploads.clear()
        plaintexts.clear()
        attachmentPicking.discard(sent.map((entry) => entry.file))
        setNotice(null)
        return carried
    }, [uploads, plaintexts])

    const openSettings = useCallback(() => void Linking.openSettings(), [])
    const canSendWith = useCallback((text: string) => canSend(draft, text), [draft])

    return {
        draft,
        room: roomLeft(draft),
        canSendWith,
        choosing,
        open,
        close,
        choose,
        remove,
        retry,
        take,
        notice,
        openSettings,
    }
}
