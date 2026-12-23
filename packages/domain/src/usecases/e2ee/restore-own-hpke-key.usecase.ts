import { lacksOwnHpkeKey } from "../../models/device"
import type { ActorUri } from "../../models/e2ee"
import type { IDeviceDirectoryPort } from "../../ports/device-directory.port"
import type { IE2eePort } from "../../ports/e2ee.port"

/**
 * Sends this device's registration again, the same keys, when the instance lists it without its HPKE
 * key (`lacksOwnHpkeKey`): no code would approve another device from it, and no passphrase be shared
 * with it. Whether it was sent again.
 */
export function restoreOwnHpkeKeyUseCase(deps: {
    e2eePort: Pick<IE2eePort, "getDeviceId" | "ownPublicKeys" | "registerDevice">
    deviceDirectoryPort: Pick<IDeviceDirectoryPort, "listDevices">
}) {
    return async (idpUrl: string, accessToken: string, actorUri: ActorUri): Promise<boolean> => {
        const own = await deps.e2eePort.ownPublicKeys()
        if (!own) return false
        const { devices } = await deps.deviceDirectoryPort.listDevices(idpUrl, accessToken)
        if (!lacksOwnHpkeKey(devices, await deps.e2eePort.getDeviceId(), own)) return false
        await deps.e2eePort.registerDevice(idpUrl, accessToken, actorUri, { again: true })
        return true
    }
}
