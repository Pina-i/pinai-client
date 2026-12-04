const turns = new WeakMap<object, Map<string, Promise<void>>>()

/**
 * `run` once every earlier turn of this conversation over the same cache has ended: the socket, a push and history
 * decrypting one conversation's messages one after the other, so the second finds held what the first decrypted.
 * Never awaits another turn of the same conversation from inside `run`.
 */
export function inConversationTurn<T>(cache: object, conversationId: string, run: () => Promise<T>): Promise<T> {
    let byConversation = turns.get(cache)
    if (!byConversation) {
        byConversation = new Map()
        turns.set(cache, byConversation)
    }
    const conversations = byConversation
    const current = (conversations.get(conversationId) ?? Promise.resolve()).then(run)
    const ended = current.then(
        () => undefined,
        () => undefined,
    )
    conversations.set(conversationId, ended)
    void ended.then(() => {
        if (conversations.get(conversationId) === ended) conversations.delete(conversationId)
    })
    return current
}
