/**
 * A push token listener running `changed` for a token not told before: Expo tells it at each read too, and a
 * registration reads it, so registering at every call would never end.
 */
export function onNewToken(changed: () => void): (token: { data: unknown }) => void {
    let told: unknown = null
    return ({ data }) => {
        if (data === told) return
        told = data
        changed()
    }
}
