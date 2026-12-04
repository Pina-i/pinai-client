import { retryUnauthorizedWith } from "@pinai/api/http"
import { isTokenValid } from "@pinai/domain/models/auth"
import { SESSION_TICK_MS, SessionKeeper } from "@pinai/domain/usecases/auth/keep-session.usecase"
import { logoutUseCase } from "@pinai/domain/usecases/auth/logout.usecase"
import { type ResumeOutcome, resumeSessionUseCase } from "@pinai/domain/usecases/auth/resume-session.usecase"
import { router } from "expo-router"
import { AppState } from "react-native"
import { getAuthPlatform, getAuthPort, getSessionRenewal } from "@/ioc"
import { useAppStore } from "@/store/store"
import { forgetPushRegistration } from "./push-notices"

const keeper = new SessionKeeper({
    renew: () => getSessionRenewal()(),
    signedIn: () => {
        const { user, idpUrl } = useAppStore.getState()
        return idpUrl ? (user?.actor_uri ?? null) : null
    },
    renewed: (accessToken) => {
        const { user, idpUrl, setSession } = useAppStore.getState()
        if (user && idpUrl) setSession(accessToken, user, idpUrl)
    },
    // The token went with the refusal: back to Welcome, to sign in again.
    ended: () => {
        useAppStore.getState().clearSession()
        backToWelcome()
    },
})

let started = false

/** The domain's {@link SessionKeeper} over the app's triggers: its tick, back in front, a refused request. Idempotent. */
export function keepSessionAlive(): void {
    if (started) return
    started = true
    retryUnauthorizedWith(() => keeper.renewNow())
    setInterval(() => keeper.renewIfDue(), SESSION_TICK_MS)
    AppState.addEventListener("change", (state) => {
        if (state === "active") keeper.renewIfDue()
    })
    keeper.track(useAppStore.getState().accessToken)
    useAppStore.subscribe((state) => keeper.track(state.accessToken))
}

// With no screen up — the app woken in the background for a push — Welcome shows at the next start anyway.
function backToWelcome(): void {
    try {
        router.replace("/")
    } catch {
        // No navigator mounted.
    }
}

let resuming: Promise<ResumeOutcome | null> | null = null

/**
 * At launch, or woken by a push: the session the keychain kept, picked up. `null` when there was none to pick up
 * — or another caller picked it up already; `ended` has cleared it; `unreachable` keeps the token, for Retry. One
 * at a time: the refresh token turns at each use, and two renewals with one token would end the session.
 */
export function resumeKeptSession(): Promise<ResumeOutcome | null> {
    resuming ??= resume().finally(() => {
        resuming = null
    })
    return resuming
}

async function resume(): Promise<ResumeOutcome | null> {
    const { accessToken, idpUrl, setSession, clearSession } = useAppStore.getState()
    if (accessToken !== null || !idpUrl) return null
    const outcome = await resumeSessionUseCase(idpUrl, getSessionRenewal(), getAuthPort()).catch(() => ({ kind: "unreachable" as const }))
    if (outcome.kind === "resumed") setSession(outcome.session.accessToken, outcome.session.user, outcome.session.idpUrl)
    if (outcome.kind === "ended") clearSession()
    return outcome
}

/**
 * Woken by a push: the kept session picked up, or — the app alive in the background, its tick asleep — a token run
 * out renewed first.
 */
export async function wakeSession(): Promise<void> {
    await resumeKeptSession()
    const { accessToken } = useAppStore.getState()
    keeper.track(accessToken)
    if (accessToken && !isTokenValid(accessToken)) await keeper.renewNow()
}

/** When this token reached the phone, on its own clock: how recent the password is, read on the IdP's clock. */
export function accessTokenArrivedAt(token: string): number | null {
    return keeper.arrivalOf(token)
}

/** Renews the session now: a refused request, a socket its session closed. The new token, or `null`. */
export function renewAccessToken(): Promise<string | null> {
    return keeper.renewNow()
}

/** Signing out: the token revoked as its store clears it, then Welcome. */
export function signOut(): void {
    forgetPushRegistration()
    const { idpUrl, clearSession } = useAppStore.getState()
    if (idpUrl) logoutUseCase(idpUrl, clearSession, getAuthPlatform())
    else router.replace("/")
}
