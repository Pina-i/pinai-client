import { ARCHIVE_CLOCK_SLACK_MS } from "../../models/history-archive"
import { savesToArchive } from "../../models/history-key"
import {
    REARCHIVE_PACE_MS,
    conversationEntries,
    rearchiveBatches,
    rearchiveConversations,
    rearchiveRefusal,
    timeWithoutWords,
} from "../../models/history-rearchive"
import type { IDeviceDirectoryPort } from "../../ports/device-directory.port"
import type { IE2eePort } from "../../ports/e2ee.port"
import type { HistoryRearchiveContext, HistoryRearchiveDeps } from "./rearchive-history.usecase"

export interface ArchiveCatchUpDeps extends Pick<HistoryRearchiveDeps, "localHistory" | "sleep" | "now"> {
    e2ee: Pick<
        IE2eePort,
        "getDeviceId" | "historyKeyStanding" | "archiveCaughtUp" | "recordArchiveCaughtUp" | "sealForRearchive" | "uploadRearchive"
    >
    deviceDirectory: Pick<IDeviceDirectoryPort, "listDevices">
}

/**
 * The messages this device read or sent before it held the words, saved from its own copy once it holds them: they
 * waited nowhere before `buffersForArchive` kept them, and past its limit still don't. Once a generation; the archive
 * keeps the entries it has. Never the whole copy: it would bring back a backup the user cleared. Throws when the
 * instance can't be reached or refuses for now: a later call does it all again.
 */
export async function catchArchiveUpUseCase(context: HistoryRearchiveContext, deps: ArchiveCatchUpDeps): Promise<void> {
    const { e2ee } = deps
    const standing = await e2ee.historyKeyStanding()
    const signedIn = context.accessToken()
    if (!signedIn || !savesToArchive(standing) || (await e2ee.archiveCaughtUp()) === standing.generation) return
    const { generation } = standing
    const local = await deps.localHistory()
    if (!local) return
    const { devices } = await deps.deviceDirectory.listDevices(context.idpUrl, signedIn)
    const without = timeWithoutWords(devices, await e2ee.getDeviceId(), generation)
    if (!without) return

    const missed = ({ createdAt }: { createdAt: string }) => {
        const at = Date.parse(createdAt)
        return without.from < without.to && at >= without.from - ARCHIVE_CLOCK_SLACK_MS && at <= without.to + ARCHIVE_CLOCK_SLACK_MS
    }
    const asOf = new Date((deps.now ?? Date.now)()).toISOString()
    const batches = rearchiveConversations(local.conversations).flatMap(({ conversationId, key }) =>
        rearchiveBatches(conversationEntries(conversationId, local.conversations[key].filter(missed), local.me, asOf)),
    )
    for (const [i, batch] of batches.entries()) {
        if (i > 0) await deps.sleep(REARCHIVE_PACE_MS)
        const accessToken = context.accessToken()
        const sealed = accessToken && (await e2ee.sealForRearchive(generation, batch))
        if (!sealed) return
        try {
            await e2ee.uploadRearchive(context.idpUrl, accessToken, sealed)
        } catch (error) {
            if (rearchiveRefusal(error) !== "skip") throw error
        }
    }
    await e2ee.recordArchiveCaughtUp(generation)
}
