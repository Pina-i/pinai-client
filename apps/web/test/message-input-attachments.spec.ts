/** The composer's attachment strip, over a transport that fails one upload. */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { act, createElement, createRef } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, describe, expect, it, vi } from "vitest"

import type { LocalFile } from "@pinai/domain/models/file"

const mocks = vi.hoisted(() => ({
    uploads: [] as { name: string; resolve: () => void; reject: (error: Error) => void }[],
}))

vi.mock("@/ioc", () => ({
    getDmPort: () => ({
        uploadAttachment: (_idp: string, _token: string, _file: LocalFile, _progress: unknown, _signal: unknown, id: string) =>
            new Promise((resolve, reject) =>
                mocks.uploads.push({
                    name: id,
                    resolve: () => resolve({ id, mime_type: "application/octet-stream", byte_size: 1, original_filename: "encrypted" }),
                    reject,
                })
            ),
    }),
    getAttachmentCryptoPort: () => ({
        encryptForUpload: async (file: LocalFile) => ({
            ciphertext: file.bytes,
            key: {
                id: `att-${file.name}`,
                key: new Uint8Array(32),
                nonce: new Uint8Array(12),
                original_filename: file.name,
                mime_type: file.mimeType,
                byte_size: file.bytes.length,
            },
        }),
    }),
    getImageProbePort: () => ({ probe: async () => null }),
    getNodeInfoPort: () => ({}),
}))
vi.mock("@/presentation/_libs/local-file", () => ({
    fileToLocalFile: async (file: File) => ({ name: file.name, mimeType: file.type, bytes: new Uint8Array(file.size) }),
}))
vi.mock("sonner", () => ({ toast: { error: vi.fn() } }))
vi.mock("@/store/store", async () => {
    const { create } = await import("zustand")
    return { useAppStore: create(() => ({ accessToken: "access-1", idpUrl: "https://idp.test" })) }
})

const { MessageInput } = await import("@/presentation/molecules/MessageInput/MessageInput")
type Handle = import("@/presentation/molecules/MessageInput/MessageInput.viewmodel").MessageInputHandle
;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

let root: Root | null = null

afterEach(async () => {
    await act(async () => root?.unmount())
    root = null
    document.body.innerHTML = ""
    mocks.uploads.length = 0
})

async function settle() {
    await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 0))
    })
}

async function composer() {
    const handle = createRef<Handle>()
    const onSend = vi.fn()
    const container = document.createElement("div")
    document.body.appendChild(container)
    await act(async () => {
        root = createRoot(container)
        root.render(
            createElement(
                QueryClientProvider,
                { client: new QueryClient() },
                createElement(MessageInput, { placeholder: "Message", onSend, handleRef: handle })
            )
        )
    })
    const attach = async (...names: string[]) => {
        await act(async () => handle.current!.addFiles(names.map((name) => new File(["x"], name, { type: "image/png" }))))
        await settle()
    }
    return { attach, onSend }
}

const button = (label: string) => document.body.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!

const upload = (name: string) => mocks.uploads.find((u) => u.name === `att-${name}`)!

describe("the composer's attachment strip", () => {
    it("still shows a failed upload as failed once the others are done", async () => {
        const { attach } = await composer()
        await attach("a.png", "b.png")

        await act(async () => upload("a.png").resolve())
        await act(async () => upload("b.png").reject(new Error("Network error during upload")))
        await settle()

        expect(document.body.textContent).toContain("Network error during upload")
    })

    it("holds Send while a failed upload is in the strip, then sends what is ready once it is removed", async () => {
        const { attach, onSend } = await composer()
        await attach("a.png", "b.png")
        await act(async () => upload("a.png").resolve())
        await act(async () => upload("b.png").reject(new Error("Network error during upload")))
        await settle()

        expect(button("Send message").disabled).toBe(true)

        await act(async () => button("Remove b.png").click())

        expect(button("Send message").disabled).toBe(false)
        await act(async () => button("Send message").click())
        expect(onSend).toHaveBeenCalledWith("", ["att-a.png"], [expect.objectContaining({ id: "att-a.png" })])
    })
})
