import type { PressableInstance } from "react-native"

/** Where an image is drawn, in the window's coordinates. */
export interface WindowFrame {
    x: number
    y: number
    width: number
    height: number
}

// The images on screen by attachment id: the viewer shrinks back to the one it shows as it closes.
const onScreen = new Map<string, { current: PressableInstance | null }>()

/** Marks the image as drawn by `view`, until the answer is called. */
export function showsOnScreen(id: string, view: { current: PressableInstance | null }): () => void {
    onScreen.set(id, view)
    return () => {
        if (onScreen.get(id) === view) onScreen.delete(id)
    }
}

/** Where the image is drawn now; `null` when it isn't on screen, or doesn't answer at once. */
export function measureAttachmentImage(id: string): Promise<WindowFrame | null> {
    const view = onScreen.get(id)?.current
    if (!view) return Promise.resolve(null)
    return new Promise((resolve) => {
        const late = setTimeout(() => resolve(null), 250)
        view.measureInWindow((x, y, width, height) => {
            clearTimeout(late)
            resolve({ x, y, width, height })
        })
    })
}
