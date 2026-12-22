import type { Attachment } from "@pinai/domain/models/dm"
import type { LocalFile } from "@pinai/domain/models/file"
import type { IDmPort, UploadProgress } from "@pinai/domain/ports/dm.port"
import { Directory, File, Paths } from "expo-file-system"
import { uploadAborted, uploadAnswer, uploadParts, uploadUrl } from "./upload-wire"

/**
 * `POST /api/attachments` from a file: React Native's `FormData` sends a file by its uri, never bytes held in memory.
 * The ciphertext is written to the app's cache under a name of its own, sent from there, and deleted whatever
 * happens — only ciphertext ever touches the disk.
 */
export class CachedFileUploadAdapter implements Pick<IDmPort, "uploadAttachment"> {
    private readonly directory = new Directory(Paths.cache, "attachment-uploads")
    private swept = false

    async uploadAttachment(
        idpUrl: string,
        accessToken: string,
        file: LocalFile,
        onProgress?: UploadProgress,
        signal?: AbortSignal,
        attachmentId?: string
    ): Promise<Attachment> {
        if (signal?.aborted) throw uploadAborted()
        const staged = await this.stage(file.bytes)
        try {
            return await send(uploadUrl(idpUrl), accessToken, uploadParts(file, staged.uri, attachmentId), onProgress, signal)
        } finally {
            try {
                staged.delete()
            } catch {
                // Never written, or already gone.
            }
        }
    }

    private async stage(bytes: Uint8Array): Promise<File> {
        // What an app killed mid-upload left behind, cleared once a run, before anything of this run is written.
        if (!this.swept) {
            this.swept = true
            if (this.directory.exists) this.directory.delete()
        }
        this.directory.create({ intermediates: true, idempotent: true })
        const staged = new File(this.directory, `${crypto.randomUUID()}.bin`)
        staged.create()
        await staged.write(bytes)
        return staged
    }
}

function send(
    url: string,
    accessToken: string,
    parts: ReturnType<typeof uploadParts>,
    onProgress: UploadProgress | undefined,
    signal: AbortSignal | undefined
): Promise<Attachment> {
    return new Promise<Attachment>((resolve, reject) => {
        // Aborted while the ciphertext was being written.
        if (signal?.aborted) {
            reject(uploadAborted())
            return
        }
        const xhr = new XMLHttpRequest()
        const abort = () => xhr.abort()
        const settle = (outcome: () => Attachment) => {
            signal?.removeEventListener("abort", abort)
            try {
                resolve(outcome())
            } catch (error) {
                reject(error)
            }
        }
        xhr.open("POST", url)
        xhr.setRequestHeader("Authorization", `Bearer ${accessToken}`)
        if (onProgress) xhr.upload.addEventListener("progress", (event) => onProgress(event.loaded, event.total))
        xhr.addEventListener("load", () => settle(() => uploadAnswer(xhr.status, xhr.responseText)))
        xhr.addEventListener("error", () =>
            settle(() => {
                throw new Error("Network error during upload")
            })
        )
        xhr.addEventListener("abort", () =>
            settle(() => {
                throw uploadAborted()
            })
        )
        signal?.addEventListener("abort", abort, { once: true })

        const form = new FormData()
        // The DOM's typing has no `{ uri, name, type }` part, which React Native's FormData sends as a file.
        for (const [name, value] of parts) form.append(name, value as unknown as string)
        xhr.send(form)
    })
}
