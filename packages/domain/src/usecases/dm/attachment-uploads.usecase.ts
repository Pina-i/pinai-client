import {
    addToDraft,
    removeFromDraft,
    retryUpload,
    uploadFailed,
    uploadProgressed,
    uploadReady,
    type AddedToDraft,
    type AttachmentDraft,
    type DraftFile,
} from "../../models/attachment-draft"
import type { LocalFile } from "../../models/file"
import type { IAttachmentCryptoPort } from "../../ports/attachment-crypto.port"
import type { IDmPort } from "../../ports/dm.port"
import type { IImageProbePort } from "../../ports/image-probe.port"
import { uploadEncryptedAttachmentUseCase } from "./upload-encrypted-attachment.usecase"

export interface UploadSession {
    idpUrl: string
    accessToken: string
}

export interface AttachmentUploadsDeps<F extends DraftFile> {
    dm: Pick<IDmPort, "uploadAttachment">
    attachmentCrypto: IAttachmentCryptoPort
    imageProbe?: IImageProbePort
    /** Read as each upload starts: the token renews while a draft waits. */
    session: () => UploadSession | null
    /** The platform's file read in full, as `uploadEncryptedAttachmentUseCase` seals it. */
    read: (file: F) => Promise<LocalFile>
    newId: () => string
    /** An upload that failed, for the screen to say; never one cancelled. */
    failed?: (file: F, reason: string) => void
}

export type AddOutcome<F extends DraftFile> = Omit<AddedToDraft<F>, "draft"> | "signed-out"

/**
 * The attachments of the message being written, one screen's: each file sealed and uploaded as soon as it is
 * added, on its own, its progress shown; cancelled, retried, or cleared once the message is sent.
 */
export class AttachmentUploads<F extends DraftFile> {
    private draft: AttachmentDraft<F> = []
    private readonly runs = new Map<string, AbortController>()
    private readonly listeners = new Set<() => void>()
    private readonly deps: AttachmentUploadsDeps<F>

    constructor(deps: AttachmentUploadsDeps<F>) {
        this.deps = deps
    }

    subscribe = (listener: () => void): (() => void) => {
        this.listeners.add(listener)
        return () => this.listeners.delete(listener)
    }

    /** The same object until something changes. */
    snapshot = (): AttachmentDraft<F> => this.draft

    add(files: readonly F[]): AddOutcome<F> {
        if (!this.deps.session()) return "signed-out"
        const { draft, added, refused } = addToDraft(this.draft, files, this.deps.newId)
        this.set(draft)
        for (const entry of added) this.start(entry.localId, entry.file)
        return { added, refused }
    }

    /** An upload under way is aborted, silently; a finished one is taken off. */
    cancel(localId: string): void {
        this.runs.get(localId)?.abort()
        this.runs.delete(localId)
        this.set(removeFromDraft(this.draft, localId))
    }

    retry(localId: string): void {
        const entry = this.draft.find((a) => a.localId === localId)
        if (entry?.stage.kind !== "failed") return
        this.set(retryUpload(this.draft, localId))
        this.start(localId, entry.file)
    }

    /** After a send: everything goes, an upload under way aborted. */
    clear(): void {
        for (const run of this.runs.values()) run.abort()
        this.runs.clear()
        this.set([])
    }

    private start(localId: string, file: F): void {
        const run = new AbortController()
        this.runs.set(localId, run)
        void this.upload(localId, file, run)
    }

    private async upload(localId: string, file: F, run: AbortController): Promise<void> {
        const current = () => this.runs.get(localId) === run
        try {
            const local = await this.deps.read(file)
            if (!current()) return
            const session = this.deps.session()
            if (!session) throw new Error("Not signed in.")
            const { attachment, key } = await uploadEncryptedAttachmentUseCase(
                this.deps.dm,
                this.deps.attachmentCrypto,
                {
                    idpUrl: session.idpUrl,
                    accessToken: session.accessToken,
                    file: local,
                    signal: run.signal,
                    onProgress: (loaded, total) => {
                        if (current()) this.set(uploadProgressed(this.draft, localId, total > 0 ? loaded / total : 0))
                    },
                },
                this.deps.imageProbe
            )
            if (!current()) return
            this.runs.delete(localId)
            this.set(uploadReady(this.draft, localId, attachment, key))
        } catch (error) {
            if (!current()) return
            this.runs.delete(localId)
            const reason = error instanceof Error ? error.message : "Upload failed"
            this.set(uploadFailed(this.draft, localId, reason))
            this.deps.failed?.(file, reason)
        }
    }

    private set(draft: AttachmentDraft<F>): void {
        if (draft === this.draft) return
        this.draft = draft
        for (const listener of this.listeners) listener()
    }
}
