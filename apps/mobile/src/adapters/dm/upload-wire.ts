import type { Attachment } from "@pinai/domain/models/dm"
import type { LocalFile } from "@pinai/domain/models/file"

/** A part as React Native's `FormData` sends a file: by its uri, read from there. */
export interface FilePart {
    uri: string
    name: string
    type: string
}

export type UploadPart = ["attachment_id", string] | ["file", FilePart]

export function uploadUrl(idpUrl: string): string {
    return `${idpUrl.replace(/\/$/, "")}/api/attachments`
}

/** The web's form, in its order: the IdP reads the id before the one file it pairs it with. */
export function uploadParts(file: Pick<LocalFile, "name" | "mimeType">, stagedUri: string, attachmentId?: string): UploadPart[] {
    const parts: UploadPart[] = attachmentId ? [["attachment_id", attachmentId]] : []
    parts.push(["file", { uri: stagedUri, name: file.name, type: file.mimeType }])
    return parts
}

/** The IdP's answer to an upload, as the web reads it: the first attachment, else its `error` or the status. */
export function uploadAnswer(status: number, body: string): Attachment {
    const parsed = parse(body)
    if (status >= 200 && status < 300) {
        const first = (parsed as { attachments?: Attachment[] } | null)?.attachments?.[0]
        if (first) return first
        throw new Error("Upload returned no attachment")
    }
    const error = (parsed as { error?: unknown } | null)?.error
    throw new Error(typeof error === "string" && error ? error : `Upload failed: ${status}`)
}

export function uploadAborted(): Error {
    return Object.assign(new Error("Upload aborted"), { name: "AbortError" })
}

function parse(body: string): unknown {
    try {
        return JSON.parse(body)
    } catch {
        return null
    }
}
