import { describe, expect, it } from "vitest"
import { signRelease } from "../app.config"

// Expo's template, as `expo prebuild` writes it (SDK 58).
const TEMPLATE = `android {
    signingConfigs {
        debug {
            storeFile file('debug.keystore')
            storePassword 'android'
            keyAlias 'androiddebugkey'
            keyPassword 'android'
        }
    }
    buildTypes {
        debug {
            signingConfig signingConfigs.debug
        }
        release {
            // Caution! In production, you need to generate your own keystore file.
            signingConfig signingConfigs.debug
            minifyEnabled enableMinifyInReleaseBuilds
        }
    }
}`

describe("the release build's signing", () => {
    const signed = signRelease(TEMPLATE)

    it("adds a release config read from the environment", () => {
        expect(signed).toMatch(/signingConfigs \{\s*debug \{[^}]*\}\s*release \{\s*if \(System\.getenv\('PINAI_KEYSTORE'\)\)/)
        for (const name of ["PINAI_KEYSTORE_PASSWORD", "PINAI_KEY_ALIAS", "PINAI_KEY_PASSWORD"]) expect(signed).toContain(`System.getenv('${name}')`)
    })

    it("signs the release with it when given, else with the debug key", () => {
        expect(signed).toMatch(
            /release \{\s*\/\/ Caution[^\n]*\n\s*signingConfig System\.getenv\('PINAI_KEYSTORE'\) \? signingConfigs\.release : signingConfigs\.debug/
        )
    })

    it("leaves the debug build on the debug key", () => {
        expect(signed).toMatch(/debug \{\s*signingConfig signingConfigs\.debug\s*\}/)
    })

    it("changes nothing a second time", () => expect(signRelease(signed)).toBe(signed))

    it("fails rather than ship a template it doesn't know", () => expect(() => signRelease("android {}")).toThrow())
})
