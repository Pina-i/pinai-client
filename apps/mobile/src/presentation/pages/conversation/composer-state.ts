import type { ReplyTarget } from "./message-actions"

export interface ComposerState {
    draft: string
    replyingTo: ReplyTarget | null
    editing: {
        messageId: string
        /** What the user had typed before the edit: back in the field once it ends. */
        draftAside: string
        /** The last save failed: the field holds the text it carried. */
        failed: boolean
    } | null
}

export type ComposerAction =
    | { type: "type"; text: string }
    | { type: "reply"; target: ReplyTarget }
    | { type: "cancelReply" }
    | { type: "sent" }
    | { type: "edit"; messageId: string; text: string; failed?: boolean }
    | { type: "leaveEdit" }

export const EMPTY_COMPOSER: ComposerState = { draft: "", replyingTo: null, editing: null }

/** The composer's draft, and the reply or the edit it is about: one at a time, an edit keeping the draft aside. */
export function composerReducer(state: ComposerState, action: ComposerAction): ComposerState {
    switch (action.type) {
        case "type":
            return { ...state, draft: action.text }
        case "reply":
            return { ...leaveEdit(state), replyingTo: action.target }
        case "cancelReply":
            return { ...state, replyingTo: null }
        case "sent":
            return { ...state, draft: "", replyingTo: null }
        case "edit":
            return {
                draft: action.text,
                replyingTo: null,
                editing: {
                    messageId: action.messageId,
                    draftAside: state.editing?.draftAside ?? state.draft,
                    failed: action.failed ?? false,
                },
            }
        case "leaveEdit":
            return leaveEdit(state)
    }
}

function leaveEdit(state: ComposerState): ComposerState {
    return state.editing ? { ...state, draft: state.editing.draftAside, editing: null } : state
}
