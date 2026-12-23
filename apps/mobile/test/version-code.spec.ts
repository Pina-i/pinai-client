import { describe, expect, it } from "vitest"
import config, { versionCode } from "../app.config"
import { version } from "../package.json"

describe("Android's build number", () => {
    it.each([
        ["0.0.0", 1],
        ["0.1.0", 1_000],
        ["0.1.12", 1_012],
        ["1.2.3", 1_002_003],
        ["0.2.0-rc.1", 2_000],
    ])("%s → %i", (of, code) => expect(versionCode(of)).toBe(code))

    it("grows with every bump", () => {
        expect(versionCode("0.1.999")).toBeLessThan(versionCode("0.2.0"))
        expect(versionCode("0.999.999")).toBeLessThan(versionCode("1.0.0"))
    })

    it.each(["1.2", "1.2.x", "1.1000.0"])("refuses %s", (of) => expect(() => versionCode(of)).toThrow())

    it("is the package's version", () => {
        expect(config.version).toBe(version)
        expect(config.android?.versionCode).toBe(versionCode(version))
    })
})
