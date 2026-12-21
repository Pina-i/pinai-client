import { noticePreview } from "@pinai/domain/models/message-notice"
import { mayEdit } from "@pinai/domain/models/own-messages"
import { mayReactTo, type MessageReaction } from "@pinai/domain/models/reaction"
import type { CachedTimelineMessage } from "@pinai/domain/ports/conversation-cache.port"
import type { SendIntent } from "@pinai/domain/usecases/dm/send-message.usecase"

// ❤️ with its variation selector, as the web's picker (emojibase) sends it: without, it would be another chip.
export const QUICK_REACTIONS = ["👍", "❤️", "😂", "😮", "😢", "🙏"] as const

export interface QuickReaction {
    emoji: string
    /** The user reacted with it already: tapping it takes it back. */
    reacted: boolean
}

/** The sheet's row of emojis, each marked when the user's own reaction is among the message's. */
export function quickReactions(reactions: readonly MessageReaction[] | undefined): QuickReaction[] {
    return QUICK_REACTIONS.map((emoji) => ({
        emoji,
        reacted: reactions?.some((reaction) => reaction.emoji === emoji && reaction.reacted && reaction.count > 0) ?? false,
    }))
}

export interface ReplyTarget {
    /** What the send carries, as the web builds it: the message's id, text and author's name. */
    to: NonNullable<SendIntent["replyTo"]>
    /** The composer bar's line: the text, else what came with it ("📷 Photo"). */
    excerpt: string
}

export function replyTarget(
    message: Pick<CachedTimelineMessage, "id" | "author" | "content" | "undecrypted" | "attachments" | "attachmentKeys">
): ReplyTarget {
    return {
        to: { id: message.id, author: message.author, content: message.content },
        excerpt: noticePreview(message) ?? message.content,
    }
}

/** What a message's sheet offers: the emojis, Reply and Edit where the user can write, Copy text on any text. */
export interface MessageActions {
    react: boolean
    reply: boolean
    edit: boolean
    copy: boolean
}

export function messageActions(
    message: Pick<CachedTimelineMessage, "status" | "undecrypted" | "content" | "authorAddress">,
    { canWrite, myAddress }: { canWrite: boolean; myAddress: string | undefined }
): MessageActions {
    const interact = canWrite && mayReactTo(message)
    return {
        react: interact,
        reply: interact,
        edit: canWrite && mayEdit(message, myAddress),
        copy: !message.undecrypted && message.content.trim() !== "",
    }
}

/** Whether a long press opens the sheet at all. */
export function offersActions(actions: MessageActions): boolean {
    return actions.react || actions.reply || actions.edit || actions.copy
}
