/** One notice per conversation: a new message's replaces the last. */
export function messageNoticeId(conversationId: string): string {
    return `message:${conversationId}`
}
