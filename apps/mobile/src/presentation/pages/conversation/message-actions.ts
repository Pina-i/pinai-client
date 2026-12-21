import type { MessageReaction } from "@pinai/domain/models/reaction"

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
