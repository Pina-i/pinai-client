import type { ExpoConfig } from "expo/config"
import { type ConfigPlugin, withAppBuildGradle, withGradleProperties } from "expo/config-plugins"
import { version } from "./package.json"

interface Face {
    file: string
    weight: number
    style?: "italic"
}

// The web's faces, at its weights: the static files Google serves.
const FONTS: Record<string, { pkg: string; faces: Face[] }> = {
    "DM Sans": {
        pkg: "dm-sans",
        faces: [
            { file: "300Light/DMSans_300Light.ttf", weight: 300 },
            { file: "400Regular/DMSans_400Regular.ttf", weight: 400 },
            { file: "500Medium/DMSans_500Medium.ttf", weight: 500 },
            { file: "700Bold/DMSans_700Bold.ttf", weight: 700 },
        ],
    },
    "Azeret Mono": {
        pkg: "azeret-mono",
        faces: [
            { file: "400Regular/AzeretMono_400Regular.ttf", weight: 400 },
            { file: "500Medium/AzeretMono_500Medium.ttf", weight: 500 },
        ],
    },
    "Instrument Serif": {
        pkg: "instrument-serif",
        faces: [
            { file: "400Regular/InstrumentSerif_400Regular.ttf", weight: 400 },
            { file: "400Regular_Italic/InstrumentSerif_400Regular_Italic.ttf", weight: 400, style: "italic" },
        ],
    },
}

const fontPath = (pkg: string, file: string) => `./node_modules/@expo-google-fonts/${pkg}/${file}`

const fontPlugin: [string, object] = [
    "expo-font",
    {
        android: {
            fonts: Object.entries(FONTS).map(([fontFamily, { pkg, faces }]) => ({
                fontFamily,
                fontDefinitions: faces.map(({ file, weight, style }) => ({ path: fontPath(pkg, file), weight, ...(style && { style }) })),
            })),
        },
        ios: {
            fonts: Object.values(FONTS).flatMap(({ pkg, faces }) => faces.map(({ file }) => fontPath(pkg, file))),
        },
    },
]

// A build leaves no Gradle nor Kotlin daemon behind: Metro runs on after it, in the same terminal, and the daemons'
// gigabytes would stay taken for nothing.
const NO_BUILD_DAEMONS: Record<string, string> = {
    "org.gradle.daemon": "false",
    "kotlin.compiler.execution.strategy": "in-process",
    // Kotlin compiles in Gradle's own JVM, so every module's compiler classes share its metaspace: 512 MB ran out.
    "org.gradle.jvmargs": "-Xmx4096m -XX:MaxMetaspaceSize=1536m -Dfile.encoding=UTF-8",
}

const withoutBuildDaemons: ConfigPlugin = (config) =>
    withGradleProperties(config, (gradle) => {
        gradle.modResults = gradle.modResults.filter((item) => item.type !== "property" || !(item.key in NO_BUILD_DAEMONS))
        for (const [key, value] of Object.entries(NO_BUILD_DAEMONS)) gradle.modResults.push({ type: "property", key, value })
        return gradle
    })

// A release build signs with the key PINAI_KEYSTORE names, read as Gradle runs (never written into android/);
// without it, with the debug key, as Expo's template does: a test APK that can't update a released one.
const RELEASE_SIGNING = `
        release {
            if (System.getenv('PINAI_KEYSTORE')) {
                storeFile file(System.getenv('PINAI_KEYSTORE'))
                storePassword System.getenv('PINAI_KEYSTORE_PASSWORD')
                keyAlias System.getenv('PINAI_KEY_ALIAS')
                keyPassword System.getenv('PINAI_KEY_PASSWORD')
            }
        }`

export function signRelease(source: string): string {
    if (source.includes("PINAI_KEYSTORE")) return source
    const debugConfig = /(signingConfigs \{\s*debug \{[^}]*\})/
    const releaseType = /(buildTypes \{[\s\S]*?release \{[\s\S]*?)signingConfig signingConfigs\.debug/
    if (!debugConfig.test(source) || !releaseType.test(source))
        throw new Error("app/build.gradle: no debug signing config or release build type to sign")
    return source
        .replace(debugConfig, `$1${RELEASE_SIGNING}`)
        .replace(releaseType, "$1signingConfig System.getenv('PINAI_KEYSTORE') ? signingConfigs.release : signingConfigs.debug")
}

const withReleaseSigning: ConfigPlugin = (config) =>
    withAppBuildGradle(config, (gradle) => {
        gradle.modResults.contents = signRelease(gradle.modResults.contents)
        return gradle
    })

/** Android's build number, which must grow with each release: 1.2.3 → 1002003. */
export function versionCode(of: string): number {
    const [major, minor, patch] = of.split(/[.-]/).map(Number)
    if (![major, minor, patch].every((n) => Number.isInteger(n) && n >= 0 && n < 1000)) throw new Error(`not a version: ${of}`)
    // Android wants it above 0: the 0.0.0 of before the first release builds as 1.
    return Math.max(1, major * 1_000_000 + minor * 1_000 + patch)
}

// Firebase's file for this app, kept out of git: its path in `GOOGLE_SERVICES_JSON` (`.env.local`, say). Without
// it the app builds all the same, with no push notices.
const googleServicesFile = process.env.GOOGLE_SERVICES_JSON || undefined

const config: ExpoConfig = {
    name: "Pīna'i",
    slug: "pinai",
    // The Expo project the push tokens belong to: the organisation's, not a person's.
    owner: "pinai",
    // release-please sets it in package.json (`mobile-vX.Y.Z`).
    version,
    orientation: "portrait",
    platforms: ["android", "ios"],
    // The sign-in comes back to `io.github.pina-i:/callback`, the scheme every IdP's mobile
    // document lists (the desktop's too: the Pina-i organisation's GitHub Pages domain, reversed).
    scheme: "io.github.pina-i",
    userInterfaceStyle: "automatic",
    icon: "./assets/icon/icon.png",
    android: {
        // Android refuses `-` in an application id.
        package: "io.github.pina_i.mobile",
        versionCode: versionCode(version),
        adaptiveIcon: {
            foregroundImage: "./assets/icon/android-foreground.png",
            monochromeImage: "./assets/icon/android-monochrome.png",
            backgroundColor: "#040c0c",
        },
        predictiveBackGestureEnabled: false,
        // A backup would carry the encrypted store but never its key, which stays in this phone's Keystore:
        // restored, the store wouldn't open. A new phone is a new device to approve.
        allowBackup: false,
        // expo-screen-capture asks these to detect screenshots before Android 14; the app only blocks them (FLAG_SECURE).
        // DETECT_SCREEN_CAPTURE stays: from Android 14 the library registers its detector as it loads, and throws without it.
        // The pickers read nothing without them either: Android's photo picker and its document picker hand over what was
        // chosen. WRITE_EXTERNAL_STORAGE stays, the camera asking it with CAMERA up to Android 9, the gallery's save up to
        // Android 10. expo-media-library declares the photo reads too: saving to the gallery needs none of them.
        blockedPermissions: [
            "android.permission.READ_EXTERNAL_STORAGE",
            "android.permission.READ_MEDIA_IMAGES",
            "android.permission.READ_MEDIA_VISUAL_USER_SELECTED",
        ],
        ...(googleServicesFile && { googleServicesFile }),
    },
    ios: {
        bundleIdentifier: "io.github.pina-i.mobile",
    },
    plugins: [
        "expo-router",
        fontPlugin,
        // The ground goes under a transparent navigation bar, as under the status bar; the layout
        // sets its buttons' colour with the theme.
        ["expo-navigation-bar", { enforceContrast: false }],
        "expo-web-browser",
        "expo-secure-store",
        "expo-sqlite",
        // Photos only, no microphone. The photo library's text is iOS's: Android's photo picker needs no permission.
        [
            "expo-image-picker",
            {
                cameraPermission: "Pīna'i uses the camera to take photos you send in a conversation.",
                photosPermission: "Pīna'i opens your photos to send the ones you choose in a conversation.",
                microphonePermission: false,
            },
        ],
        // Saving only: Android reads no photo, video or audio for it; iOS adds to the library without reading it.
        [
            "expo-media-library",
            {
                savePhotosPermission: "Pīna'i saves images you choose to your photo library.",
                granularPermissions: [],
            },
        ],
        // The status bar's icon, tinted with Black Pearl's ripple; the channel the instance's notices name.
        ["expo-notifications", { icon: "./assets/icon/notification.png", color: "#65c6af", defaultChannel: "sign-ins" }],
        [
            "expo-splash-screen",
            {
                image: "./assets/icon/splash-light.png",
                imageWidth: 160,
                // Black Pearl's grounds, dark and light (`pnpm themes`).
                backgroundColor: "#f1f7f6",
                dark: { image: "./assets/icon/splash.png", backgroundColor: "#040c0c" },
            },
        ],
    ],
    // No typed routes: they are generated by the dev server into the gitignored `.expo/`, so the
    // typecheck would differ between a checkout and CI.
    experiments: {
        reactCompiler: true,
    },
    extra: {
        // What an Expo push token is minted for (`eas init`).
        eas: { projectId: "ff49a041-dfde-4d07-b577-75115962ffb7" },
        pushNotices: googleServicesFile !== undefined,
    },
}

export default withReleaseSigning(withoutBuildDaemons(config))
