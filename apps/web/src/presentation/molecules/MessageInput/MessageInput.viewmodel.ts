import { useCallback, useImperativeHandle, useRef, useState, useSyncExternalStore, type RefObject } from "react"
import { toast } from "sonner"
import {
    MAX_ATTACHMENTS_PER_MESSAGE,
    MAX_ATTACHMENT_BYTE_SIZE,
    canSend as draftCanSend,
    draftToSend,
    uploadingCount as draftUploadingCount,
    type DraftAttachment,
} from "@pinai/domain/models/attachment-draft"
import type { AttachmentBlobKey } from "@pinai/domain/models/e2ee"
import { AttachmentUploads } from "@pinai/domain/usecases/dm/attachment-uploads.usecase"
import { formatBytes } from "@/presentation/_libs/attachments"
import { fileToLocalFile } from "@/presentation/_libs/local-file"
import { getAttachmentCryptoPort, getDmPort, getImageProbePort } from "@/ioc"
import { useAppStore } from "@/store/store"

/** A file that the user has staged for sending. */
export type PendingAttachment = DraftAttachment<File>

/** Imperative handle so the conversation page can pump dropped files in. */
export interface MessageInputHandle {
    addFiles: (files: File[]) => void
}

interface UseMessageInputViewModelArgs {
    /**
     * `attachmentKeys` is aligned with `attachmentIds` by id (same
     * length, populated whenever the corresponding upload was the
     * encrypted-upload path — which it always is in 5c.4+).
     */
    onSend: (
        content: string,
        attachmentIds: string[],
        attachmentKeys: AttachmentBlobKey[],
    ) => void | Promise<void>
    onType?: () => void
    handleRef?: RefObject<MessageInputHandle | null>
}

export interface MessageInputViewModel {
    value: string
    setValue: (next: string) => void
    pending: readonly PendingAttachment[]
    /** True while any pending attachment is mid-upload. Send is blocked. */
    isUploading: boolean
    uploadingCount: number
    hasFailedUpload: boolean
    /** True when send has been invoked and the parent's onSend is awaiting. */
    isSending: boolean
    canSend: boolean
    pickedFileInputRef: RefObject<HTMLInputElement | null>
    onPickClick: () => void
    onFileInputChange: (e: React.ChangeEvent<HTMLInputElement>) => void
    onAddFiles: (files: File[]) => void
    onRemovePending: (localId: string) => void
    onSubmit: () => Promise<void>
    onEmojiSelect: (emoji: string) => void
}

function uploadSession() {
    const { accessToken, idpUrl } = useAppStore.getState()
    return accessToken && idpUrl ? { accessToken, idpUrl } : null
}

export function useMessageInputViewModel(args: UseMessageInputViewModelArgs): MessageInputViewModel {
    const [uploads] = useState(
        () =>
            new AttachmentUploads<File>({
                dm: getDmPort(),
                attachmentCrypto: getAttachmentCryptoPort(),
                imageProbe: getImageProbePort(),
                session: uploadSession,
                read: fileToLocalFile,
                newId: () => crypto.randomUUID(),
                failed: (file, reason) => toast.error(`${file.name}: ${reason}`),
            }),
    )
    const pending = useSyncExternalStore(uploads.subscribe, uploads.snapshot)

    const [value, setValueRaw] = useState("")
    const [isSending, setIsSending] = useState(false)

    const pickedFileInputRef = useRef<HTMLInputElement | null>(null)

    const uploadingCount = draftUploadingCount(pending)
    const isUploading = uploadingCount > 0
    const hasFailedUpload = pending.some((p) => p.stage.kind === "failed")
    const canSend = !isSending && draftCanSend(pending, value)

    function setValue(next: string) {
        setValueRaw(next)
        if (next.trim().length > 0) args.onType?.()
    }

    const onAddFiles = useCallback(
        (files: File[]) => {
            if (files.length === 0) return
            const outcome = uploads.add(files)
            if (outcome === "signed-out") {
                toast.error("Not signed in.")
                return
            }
            for (const { file, reason } of outcome.refused) {
                if (reason === "too-large") toast.error(`${file.name} is larger than ${formatBytes(MAX_ATTACHMENT_BYTE_SIZE)}.`)
            }
            if (!outcome.refused.some((r) => r.reason === "too-many")) return
            if (outcome.added.length === 0) {
                toast.error(`Up to ${MAX_ATTACHMENTS_PER_MESSAGE} attachments per message.`)
            } else {
                toast.error(`Only the first ${outcome.added.length} file(s) were added.`)
            }
        },
        [uploads],
    )

    function onPickClick() {
        pickedFileInputRef.current?.click()
    }

    function onFileInputChange(e: React.ChangeEvent<HTMLInputElement>) {
        const files = Array.from(e.target.files ?? [])
        // Reset so the same file can be re-picked later.
        e.target.value = ""
        onAddFiles(files)
    }

    function onRemovePending(localId: string) {
        uploads.cancel(localId)
    }

    async function onSubmit() {
        if (!canSend) return
        const content = value.trim()
        const { attachmentIds, attachmentKeys } = draftToSend(pending)

        setIsSending(true)
        try {
            await args.onSend(content, attachmentIds, attachmentKeys)
            // Clear after a successful onSend — failures should keep the draft.
            setValueRaw("")
            uploads.clear()
        } finally {
            setIsSending(false)
        }
    }

    function onEmojiSelect(emoji: string) {
        setValueRaw((prev) => prev + emoji)
        args.onType?.()
    }

    useImperativeHandle(args.handleRef, () => ({ addFiles: onAddFiles }), [onAddFiles])

    return {
        value,
        setValue,
        pending,
        isUploading,
        uploadingCount,
        hasFailedUpload,
        isSending,
        canSend,
        pickedFileInputRef,
        onPickClick,
        onFileInputChange,
        onAddFiles,
        onRemovePending,
        onSubmit,
        onEmojiSelect,
    }
}
