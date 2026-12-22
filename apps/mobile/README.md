# Pīna'i mobile

The Pīna'i app for Android (iOS later), built with [Expo](https://expo.dev) (SDK 58) and Expo
Router. It runs as a development build, not in Expo Go: it carries native code of its own
(Unistyles, and later the MLS engine and the sign-in's callback scheme).

## Set up a Linux machine once

- The Android SDK with platform 36, its build tools and the emulator — Android Studio installs
  them (`~/Android/Sdk`).
- A JDK for Gradle: Expo asks for 17; Android Studio's own (`/opt/android-studio/jbr`, 21) builds
  it too.
- In your shell (`~/.zshrc`):

  ```sh
  export ANDROID_HOME=$HOME/Android/Sdk
  export JAVA_HOME=/opt/android-studio/jbr
  export PATH=$PATH:$ANDROID_HOME/emulator:$ANDROID_HOME/platform-tools
  ```

## Run it

On a phone: turn on **Developer options → USB debugging**, plug it in, check it shows in
`adb devices`. Or start an emulator. Then, from the repository's root:

```sh
pnpm android:mobile   # forwards Metro and Alice's port, then builds, installs and starts Metro
```

It stops at once when no phone or emulator is connected.

The app carries the MLS engine as a native Rust library, which `android` builds first (`pnpm
android:mobile` does): a minute or two the first time, then only when the Rust sources changed.
It needs, once:

```sh
rustup target add aarch64-linux-android x86_64-linux-android
cargo install cargo-ndk --locked
```

and an Android NDK (Android Studio → SDK Manager → SDK Tools → NDK, found under `$ANDROID_HOME/ndk`,
or set `ANDROID_NDK_HOME`). The script names whatever is missing. `pnpm --filter @pinai/mobile
native-mls --force` rebuilds it regardless.

For iOS, `pnpm --filter @pinai/mobile native-mls:ios` builds it for the iPhone and both simulators
(`rustup target add aarch64-apple-ios aarch64-apple-ios-sim x86_64-apple-ios` once), with its Swift
bindings, into `modules/openmls/ios/generated/`. The libraries build on any system — a check that the
Rust builds for iOS —; `OpenMlsNative.xcframework`, which the app links, takes macOS (`lipo`,
`xcodebuild`).

An emulator is started from Android Studio's Device Manager, or with `emulator -avd <name>`.

The first build compiles the native code (a quarter of an hour). After that, `pnpm dev:mobile`
starts Metro alone, and changes to the JavaScript reload in place; rebuild only when a native
dependency or `app.config.ts` changes. `pnpm android:mobile` generates `android/` only when it is
missing: after a change to `app.config.ts` or a native dependency added, `pnpm rebuild:mobile`
regenerates it (Expo's `prebuild --platform android`), clears Metro's cache — stale once a package is
added, it fails the dev bundle ("Failed to replace … HMRClient.js") — then builds and runs as `pnpm
android:mobile` does, Metro included, in the same terminal; `pnpm prebuild:mobile` regenerates it
alone.

Metro serves on port 8095, not its default 8081, which is Bob's dev instance: with Metro there, Bob's
instance can't start and nothing reaches him. Its QR code points at the computer's Wi-Fi address: the
phone must be on the same Wi-Fi. Over USB instead, `pnpm dev:mobile --localhost` and `adb reverse
tcp:8095 tcp:8095` (the build sets it up; again after replugging).

A build leaves no Gradle nor Kotlin daemon behind (`app.config.ts` sets `org.gradle.daemon=false`
and the Kotlin compiler in-process): its memory is given back before Metro runs. Gradle and the
emulator together still want a lot of it: if the build dies, close the emulator while it builds, or
give Gradle fewer workers (`--max-workers=6` in `android/`'s `./gradlew assembleDebug`).

### On iOS

Not built yet: iOS needs a Mac with Xcode. There, with an iPhone simulator or a phone, from the repository's root:

```sh
rustup target add aarch64-apple-ios aarch64-apple-ios-sim x86_64-apple-ios   # once
pnpm ios:mobile   # the native library for iOS, then builds, installs and starts Metro
```

The development control screens open by link (`xcrun simctl openurl booted io.github.pina-i://dev/mls-check`); the
check scripts are adb's, Android only. Push notices on iOS take an Apple Developer account and its APNs key in the
Expo project's credentials.

### A local instance

The phone's `localhost` is not the computer's. `adb reverse` makes it so, for the emulator and a
USB phone alike, so the instance keeps the address it was set up with. From the repository's root,
for every phone and emulator connected — again after one restarts or is plugged back:

```sh
pnpm reverse:mobile        # Metro (8095), Alice's instance (8088) and Bob's (8081)
pnpm reverse:mobile 8090   # Metro and an instance on another port
```

Only the development build may use plain HTTP; a release build refuses it. Signing in needs an
instance recent enough to serve `/clients/mobile.json` (`curl <instance>/clients/mobile.json`
answers it): type its address in "Your
server" (`localhost:8080`), and its pages open in the system's sheet. A phone running a build from
before a native dependency was added shows a red error on reload: build again.

Recreating an instance doesn't clear the phone: it still holds its words and its device for the account,
and may go straight in by them. Clear the app's data on every phone and emulator
connected — no build needed —, which signs it out and makes it a new device at the next sign-in:

```sh
pnpm clear:mobile   # the app's data cleared, nothing built
pnpm fresh:mobile   # cleared, then regenerated, built and run as pnpm rebuild:mobile does
```

### Push notices

A phone told by its instance, with the app closed, that a device asks to sign in or to start the
history over goes through Expo's push service, which holds the app's FCM key
(`identity-provider/specs/push.md` in the `pinai` repository). A build needs Firebase's file for
the app, kept out of git: its path in `GOOGLE_SERVICES_JSON`, which Expo reads from `.env.local`:

```sh
# apps/mobile/.env.local
GOOGLE_SERVICES_JSON=/home/you/.config/Pinai/google-services.json
```

Without it the app builds all the same, and neither asks for the permission nor registers. The
Expo project is `@pinai/pinai` (`extra.eas.projectId` in `app.config.ts`); its FCM V1 key is
uploaded once in its credentials on expo.dev. A change of the file, like any of `app.config.ts`,
takes `pnpm rebuild:mobile`.

### Checking on a device

The development build has control screens that play a contract on the phone: each scenario with its
time, the errors in full, and "Run again". A release build has none of them. From the repository's
root, with one phone or emulator connected (`--serial <id>` picks one among several, as `adb devices`
lists them):

```sh
pnpm --filter @pinai/mobile mls:check       # the app open, Metro serving it
pnpm --filter @pinai/mobile argon2:check    # the app open, Metro serving it
pnpm --filter @pinai/mobile storage:check   # Metro serving the app; it starts the app itself
```

Each prints every scenario with its time, each failure in full, and the result.

- `mls:check` opens `io.github.pina-i://dev/mls-check`: the MLS engine's contract
  (`@pinai/mls/contract`) on the native library, `[mls-check] 18/18 passed in … ms`.
- `argon2:check` opens `dev/argon2-check`: Argon2id's known answers (`@pinai/crypto/contract/argon2`) on
  the native library, `[argon2-check] 6/6 passed in … ms` — the 24 words' case shows how long checking
  words takes on this phone.
- `storage:check` checks the encrypted store on the phone's SQLite and Keystore, never touching the
  app's own store:
  1. It plays the store's contract (`@pinai/crypto/contract/storage`) on throwaway databases and keys,
     deleted after: `[storage-check] 26/26 passed in … ms`.
  2. It writes a sealed marker and two members' MLS groups (`restart: written`).
  3. It kills the app and starts it again.
  4. It checks everything came back and that one member reads what the other writes
     (`restart: all back`).

  It starts the app on Metro at `http://localhost:8095`, the address `pnpm android:mobile` forwards;
  `--metro <url>` gives another.

Each exits non-zero when a scenario failed or no answer came in time.

## A release APK

```sh
pnpm apk:mobile   # android/app/build/outputs/apk/release/app-release.apk, for phones (arm64-v8a)
```

It builds the MLS library, regenerates `android/` and runs Gradle's release build: a heavy job, run nothing
else beside it. It signs with the key `PINAI_KEYSTORE` names, with `PINAI_KEYSTORE_PASSWORD`,
`PINAI_KEY_ALIAS` and `PINAI_KEY_PASSWORD`; without them, with the debug key, an APK that can't update a
released one. A release build refuses plain HTTP: a local instance takes the development build. The CI's
builds and the releases (`mobile-vX.Y.Z`) are in the root README's § The mobile app.

## Generated files

- `pnpm themes` — `src/theme/themes.generated.ts` from `design-system/tokens.json`, a copy of the
  Pīna'i Design System's tokens (its `project/ds/…/tokens.json`). Colours become hex, as a browser
  paints the `oklch`; what the design system leaves to components (the popover, the light themes'
  inks, the grain, the motif's opacity, the ambient wash) follows the web's `apps/web/src/index.css`
  and is written into `scripts/theme-tokens.mjs`. Run it again when either changes.
- `pnpm assets` — from `design-system/motifs/` (the web's motif SVGs) and the desktop's icon
  (`apps/desktop/build/icon.svg`): the motif tiles in `assets/motifs/` with their index
  `src/presentation/atoms/motif/tiles.generated.ts`, and the app icon, its Android layers and the
  splash in `assets/icon/`.

All of them are committed. `android/` and `ios/` are not: Expo's prebuild generates them from
`app.config.ts`.

## Checks

From the repository's root, `pnpm lint`, `pnpm typecheck` and `pnpm test` include the app.
`pnpm dlx expo-doctor` in this folder checks the dependencies against the SDK.

The fonts' licences (SIL Open Font License) are in `assets/licenses/`.
