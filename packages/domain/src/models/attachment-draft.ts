import type { Attachment } from "./dm"
import type { AttachmentBlobKey } from "./e2ee"
import { formatBytes } from "./file"

/** The IdP's default `ATTACHMENT_MAX_FILES_PER_MESSAGE`. */
export const MAX_ATTACHMENTS_PER_MESSAGE = 5

/** The IdP's default `ATTACHMENT_MAX_BYTE_SIZE`, which it measures on the sealed bytes. */
export const MAX_ATTACHMENT_BYTE_SIZE = 50 * 1024 * 1024

// The AES-GCM tag the sealing appends.
const SEAL_OVERHEAD = 16

/** What a draft needs of a picked file; each platform keeps its own handle on it (a browser `File`, a picker's uri). */
export interface DraftFile {
    name: string
    size: number
}

export type DraftStage =
    { kind: "uploading"; progress: number } | { kind: "ready"; attachment: Attachment; key: AttachmentBlobKey } | { kind: "failed"; reason: string }

export interface DraftAttachment<F extends DraftFile = DraftFile> {
    /** This device's own id for it, until the IdP's comes. */
    localId: string
    file: F
    stage: DraftStage
}

/** The attachments a message being written carries, in the order they were added. */
export type AttachmentDraft<F extends DraftFile = DraftFile> = readonly DraftAttachment<F>[]

export type DraftRefusal = "too-many" | "too-large"

export interface AddedToDraft<F extends DraftFile> {
    draft: AttachmentDraft<F>
    added: DraftAttachment<F>[]
    refused: { file: F; reason: DraftRefusal }[]
}

/**
 * Files added, each uploading from 0, as many as the message has room for; one the instance would refuse for its size
 * and those past the room are refused, for the screen to say.
 */
export function addToDraft<F extends DraftFile>(draft: AttachmentDraft<F>, files: readonly F[], newId: () => string): AddedToDraft<F> {
    let room = Math.max(0, MAX_ATTACHMENTS_PER_MESSAGE - draft.length)
    const added: DraftAttachment<F>[] = []
    const refused: AddedToDraft<F>["refused"] = []
    for (const file of files) {
        if (file.size + SEAL_OVERHEAD > MAX_ATTACHMENT_BYTE_SIZE) refused.push({ file, reason: "too-large" })
        else if (room === 0) refused.push({ file, reason: "too-many" })
        else {
            room -= 1
            added.push({ localId: newId(), file, stage: { kind: "uploading", progress: 0 } })
        }
    }
    return { draft: added.length > 0 ? [...draft, ...added] : draft, added, refused }
}

/** What the screen says of the files an add refused: each one too large by its name, then the room, once. */
export function refusalLines<F extends DraftFile>({ added, refused }: Omit<AddedToDraft<F>, "draft">): string[] {
    const lines = refused
        .filter(({ reason }) => reason === "too-large")
        .map(({ file }) => `${file.name} is larger than ${formatBytes(MAX_ATTACHMENT_BYTE_SIZE)}.`)
    if (refused.some(({ reason }) => reason === "too-many")) {
        lines.push(
            added.length === 0
                ? `Up to ${MAX_ATTACHMENTS_PER_MESSAGE} attachments per message.`
                : `Only the first ${added.length} file(s) were added.`
        )
    }
    return lines
}

function withStage<F extends DraftFile>(draft: AttachmentDraft<F>, localId: string, change: (stage: DraftStage) => DraftStage): AttachmentDraft<F> {
    const index = draft.findIndex((a) => a.localId === localId)
    if (index < 0) return draft
    const stage = change(draft[index].stage)
    if (stage === draft[index].stage) return draft
    const next = [...draft]
    next[index] = { ...draft[index], stage }
    return next
}

/** An upload's progress, 0..1; only while it uploads. */
export function uploadProgressed<F extends DraftFile>(draft: AttachmentDraft<F>, localId: string, progress: number): AttachmentDraft<F> {
    const clamped = Math.min(1, Math.max(0, Number.isFinite(progress) ? progress : 0))
    return withStage(draft, localId, (stage) =>
        stage.kind === "uploading" && stage.progress !== clamped ? { kind: "uploading", progress: clamped } : stage
    )
}

export function uploadReady<F extends DraftFile>(
    draft: AttachmentDraft<F>,
    localId: string,
    attachment: Attachment,
    key: AttachmentBlobKey
): AttachmentDraft<F> {
    return withStage(draft, localId, (stage) => (stage.kind === "uploading" ? { kind: "ready", attachment, key } : stage))
}

export function uploadFailed<F extends DraftFile>(draft: AttachmentDraft<F>, localId: string, reason: string): AttachmentDraft<F> {
    return withStage(draft, localId, (stage) => (stage.kind === "uploading" ? { kind: "failed", reason } : stage))
}

/** A failed upload back to uploading, from 0. */
export function retryUpload<F extends DraftFile>(draft: AttachmentDraft<F>, localId: string): AttachmentDraft<F> {
    return withStage(draft, localId, (stage) => (stage.kind === "failed" ? { kind: "uploading", progress: 0 } : stage))
}

export function removeFromDraft<F extends DraftFile>(draft: AttachmentDraft<F>, localId: string): AttachmentDraft<F> {
    return draft.some((a) => a.localId === localId) ? draft.filter((a) => a.localId !== localId) : draft
}

export function uploadingCount(draft: AttachmentDraft): number {
    return draft.filter((a) => a.stage.kind === "uploading").length
}

/** Some text, or an attachment ready; never while one still uploads, nor while a failed one waits to be retried or removed. */
export function canSend(draft: AttachmentDraft, text: string): boolean {
    if (draft.some((a) => a.stage.kind !== "ready")) return false
    return text.trim().length > 0 || draft.length > 0
}

/** What a send carries: the ready attachments' ids and their keys, aligned. */
export function draftToSend(draft: AttachmentDraft): { attachmentIds: string[]; attachmentKeys: AttachmentBlobKey[] } {
    const ready = draft.flatMap((a) => (a.stage.kind === "ready" ? [a.stage] : []))
    return { attachmentIds: ready.map((r) => r.attachment.id), attachmentKeys: ready.map((r) => r.key) }
}
