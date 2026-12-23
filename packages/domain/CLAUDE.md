# @pinai/domain

The business core, as its own workspace package: models, ports and use cases.

Consumed as source TypeScript — there is no build step. `exports` maps
`@pinai/domain/<path>` straight onto `src/<path>.ts`, so an import reads the
same as it did when this was a folder, with the package name in front of it.

It depends on nothing. Not as a convention — `package.json` lists no
dependencies, so an import of anything outside simply fails to resolve. The
eslint rules are the second line, and they say what to do instead.

What follows covers the entries whose rationale is not obvious from reading
them — why a port is shaped the way it is, why a type lives here. It is not
an index: most of the models, ports and use cases are exactly what their
names say, and listing all fifty-odd would age badly and help nobody.

`tsconfig.json` explains the one compromise: `DOM` is in `lib` because `URL`,
`URLSearchParams`, `AbortSignal` / `AbortController`, `atob`, `TextEncoder` / `TextDecoder` and the
timers (`setTimeout` / `clearTimeout`: `ShareWait`) have no smaller lib to come from.
They are the entire platform surface this package assumes — all present in browsers,
on Hermes and in Node —, and eslint blocks the browser-only globals that admitting
`DOM` would otherwise allow.

## Modules

### models/auth.ts
- `UserProfile` — sub, email, preferred_username; `admin`, an admin of the
  instance (`/userinfo`)
- `OidcConfig` — authorization/token/userinfo endpoints
- `AuthSession` — access token + user profile
- `CallbackResult` — how a sign-in came back: `signed-in`, `cancelled` (the
  IdP's "Another home", `access_denied`; `returnTo` where the user was, when
  only the password was asked again) or `refused` (any other `error`, its
  code kept only when it looks like one — never the IdP's description)
- `isTokenValid(token)` — checks the JWT `exp` claim (no signature
  verification — that is the IdP's job). Used by the route guards.
- `IssuedTokens` — what `/token` answers: access + refresh token
- `renewAfter(token)` — when to renew: 80 % of the lifetime (`exp - iat`),
  counted from the token's arrival rather than its `iat`, so a device whose
  clock disagrees with the IdP's still renews on time
- `signedInRecently(token, arrivedAt?, now?)` — the password typed within `RECENT_SIGN_IN_MS`
  (9 minutes: the IdP's 10, a minute kept in hand), timed on the IdP's clock: `iat − auth_time`
  plus the time since the token arrived on this device's own clock, so a device clock set wrong
  can't loop on the password. Without the arrival (`presentation/_libs/session-renewal.ts` records
  it), either clock saying recent is taken and the IdP's `401` settles the rest. No `auth_time`,
  not recent. Read before a start over, which mints nothing without it
- `sessionIdOf(token)` — the token's `sid`, lowercased: the session a device signs to name itself
  on it; a renewed token keeps it
- `clockLeadOf(token, arrivedAt)` — how far this device's clock runs ahead of the IdP's: the
  token's arrival against its `iat`, network time counted as lead

### ports/auth.port.ts
- `IAuthPort` — interface for OIDC operations
  - `discoverConfig(idpUrl)` — fetch `.well-known/openid-configuration`
  - `exchangeCode(params)` — POST to `/token`, returns `IssuedTokens`
  - `refresh(params)` — the refresh grant: the next pair, `null` when the IdP
    refused the token (the session is over), a rejection when it couldn't be
    reached (the token is then still good to present again)
  - `revoke(params)` — RFC 7009: the refresh token, and its session with it
  - `fetchUserInfo(endpoint, token)` — GET `/userinfo`, returns UserProfile
- `AuthPlatform` — the platform half of the flow, injected as one argument:
  - `clientId(issuer)` — this build's client at that IdP: the web deployment's
    own document, or the desktop's, which every IdP serves itself
  - `browserSession` — the app's session hangs under the browser's (the IdP's
    cookie signs it in again silently on that session, `/logout` ends it with
    the browser's, `/revoke` alone); false on the desktop, whose session is its
    own: `offline_access` and `prompt=login` at sign-in, no silent sign-in,
    sign-out by revoking its refresh token
  - `IPkcePort` — randomness + SHA-256
  - `IAuthSessionStore` — sync scratch space keyed by `AuthSessionKey`,
    surviving the hand-off to the IdP (`sessionStorage` on the web)
  - `ISessionTokenStore` — where the refresh token waits (`set`, `take`,
    `clear`): memory on the web, never web storage; the keychain on a device
  - `IAuthNavigationPort` — callback/post-logout URLs and the hand-off
  - `appearance()` — the `theme` and `motif` the IdP's sign-in pages should
    paint (`appearanceHints` in `models/user-settings.ts`): this device's,
    once someone has signed in on it (its settings copy has an `owner`),
    else nothing and the IdP shows its own. Read where the platform keeps
    the appearance, so each platform answers it

### usecases/auth/resume-session.usecase.ts
- Picks up a session the platform kept across restarts (the desktop's and the
  mobile app's, in the keychain): a renewal, then `/userinfo`. Nothing to pick up
  on the web. Run by the route guard and the landing before anything else.
  `ResumeOutcome`: `resumed`, `ended` (none kept, or refused), `unreachable` (the
  renewal or `/userinfo` out of reach, `isUnreachable`: the token kept — the mobile
  app says so and offers Retry); any other failure is thrown

### usecases/auth/renew-session.usecase.ts
- `renewSessionUseCase(authPort, platform)` — the page's one renewer:
  `renewed`, `ended` (refused, or no token held) or `unreachable` (the token
  put back)
- One renewal at a time, whoever asks — a timer, a refused request, a closed
  socket: the IdP rotates the token at each use, and a token presented twice
  outside its minute of grace ends the session

### usecases/auth/keep-session.usecase.ts
- `SessionKeeper` — when to renew and what an answer means, for every client: a token tracked
  (`track`) is due at `renewAfter` from its arrival on this device; `renewIfDue` is what the
  platform's triggers call (its tick, `SESSION_TICK_MS`: a timer stops while the device sleeps;
  back in front; back online), `renewNow` a refused request or a closed socket. Unreachable: tried
  again `RENEWAL_RETRY_MS` (15 s) on, within the IdP's minute of grace; ended: `ended` once, until
  a new session's token is tracked (an app signs in again without reloading); an answer reaching
  someone else signed in — or nobody — is dropped. `arrivalOf` — the tracked token's arrival, for
  `signedInRecently` and `clockLeadOf`. The web's `presentation/_libs/session-renewal.ts` wires it

### ports/session.port.ts · usecases/auth/link-session-device.usecase.ts
- `ISessionPort` — `linkDevice` names the E2EE device this session signed in,
  so revoking the device signs it out, with its proof: the root key's signature over
  `PINAI-SESSION-DEVICE-v1` for the session (`IE2eePort.signSessionDevice`, never the key);
  `signOutOtherDevices` ends every other session of the account
- `name-session-device.usecase.ts` — every naming (the link below, `set-up-this-device`): the
  proof over `sessionIdOf(accessToken)`; `device_proof_invalid` registers the device again
  (`registerDevice(…, { again: true })`, the same keys) and names it once more, a second refusal
  thrown in plain words, never tried again
- `linkSessionDeviceUseCase` links only once the device exists: on a first
  sign-in, the onboarding creates it after the route guard first runs. It
  registers the device again first when it has to (`IE2eePort.registerDevice`:
  near the attestation's end, or no HPKE key yet), then names it — a failed
  registration all the same (answered as `registrationFailure`, tried again at
  the next page load or tick), but for `device_mismatch`, thrown
- `usecases/auth/sign-in-again.usecase.ts` — a refusal coded `device_mismatch`
  (`isDeviceMismatch`, `models/idp-error.ts`): this device's storage was wiped
  while its session lived, so the session names the device it was. The web app
  revokes its refresh token (`IAuthPort.revoke`, the token taken from
  `AuthPlatform.tokens`) and signs in at once: silent while the IdP's browser
  session lives, its next exchange opens a new session under it, and the
  browser's other web apps stay signed in. Never the IdP's logout: a renewal
  holding the token is awaited (the injected renewer joins it) and the token
  taken again; with none still, it signs in all the same, and the next page,
  holding the callback's token, revokes it. A token is revoked only at the
  endpoint discovery named, which every Pīna'i IdP does. The
  desktop clears its token, which revokes it, and signs in at once, which
  opens a new app session. Once a page: a second refusal meanwhile joins the
  first
- `deviceStatus` (`models/device.ts`) — revoked, signed in (active when its
  session was last used), or signed out and free to sign in again

### ports/mls-engine.port.ts
- `IMlsEngine` — the MLS engine as the rest of the client sees it, plus
  `MlsCiphertext` / `AddMemberOutput` / `ProcessOutcome`
- **Asynchronous throughout by design**, even though the WASM bundle
  behind it is synchronous: Hermes has no WebAssembly, so React Native
  will drive the same Rust crate through a native binding, and whether
  that binding can be synchronous is not yet known. Retrofitting
  `sync → async` later would rework the whole message path.
- Bytes in, bytes out — every implementation must agree byte-for-byte;
  `@pinai/mls/contract` is the contract, played on every build.
- The leaf key before its credential (`generateSignatureKey`, then
  `setIdentity(credential, key)`), so the device's root key signs it in. What
  the leaf checks need: `inspectKeyPackage`, `groupLeaves` (`MlsLeaf`, `own`
  marked), a commit's `leavesMet`; `updateOwnCredential` for the device's own
  leaf.
- Every commit answers `CommitOutput`: the commit and the GroupInfo of the
  epoch it opens, posted together. `joinByExternalCommit` is pending as a
  commit is — `mergePendingCommit` holds the group, `clearPendingCommit` drops
  it — and shows the tree it makes (`leaves`). A proposal received is ignored
  (`kind: "proposal"`). A commit received answers its `joiner` when it is an
  external one; one removing a leaf of another account is refused
  (`refusesExternalCommit`, `models/new-device.ts`).

### ports/hpke.port.ts
- `IHpkePort` — RFC 9180 base mode, one suite (DHKEM(X25519, HKDF-SHA256),
  HKDF-SHA256, AES-128-GCM): `generateKeyPair`, `seal` (a low-order key
  refused), `open`. Beside `IMlsEngine`, not on it: nothing of a group takes
  part. The engine's implementations supply it, from the same crate.

### models/leaf-trust.ts
- `LeafCredential` — the v2 credential, decoded (the bytes are
  `@pinai/mls/leaf-credential`'s); `LeafClaim` / `MlsLeaf` — a leaf's credential
  (`null` when it is none) and signature key.
- `LeafVerdict` / `LeafRefusal` — what `@pinai/crypto`'s checks found.
  `admitsClaim` — a claimed KeyPackage is added only as the very device it was
  claimed for, over the root key a sibling was approved over. `leafOrigin` —
  `forged` only when a check shows it; `unsettled` (unreachable, expired) is
  taken at its word. `UntrustedLeaf` — a leaf met in a group that failed, or
  an own-account one not trusted (`OwnLeafRefusal`), named by its
  credential's unverified word (`IE2eePort.onTrustEvent`, `trustSnapshot`).
  `sameCredential` — whether a device's own leaf carries the credential it
  would make now (`refreshOwnLeaf`), its approvals included (none and an empty
  list the same).
- `LeafApproval` — how the leaf's device was approved, as its credential carries it
  (`identity-provider/specs/e2ee.md § 3.4`): by the words (`generation`,
  `approval_public_key`) or by a partner's root key (`device_id`), both over
  `PINAI-DEVICE-APPROVAL-v1`. `leafApprovals` — the one order a device writes them in:
  the words' first, then its partners' by device id, each once, so the credential it
  would make compares with its leaf's. Members checking them: `models/new-device.ts`.

### models/name.ts
- One rule for every name people type — a device's, a group's, the account's display name — as the
  IdP takes it. `readableName` drops control and invisible characters (the IdP's list; ZWJ/ZWNJ
  kept: emoji), trims, and is `null` when nothing readable is left (blank, or only joiners or
  whitespace). `nameLength` counts code points, as the IdP does; `cutName(text, max)` cuts within
  them between whole characters (`Intl.Segmenter` graphemes): an emoji of several code points — a
  family, a flag, a skin tone — is dropped whole, never split. Without `Intl.Segmenter` (Firefox
  before 125) it cuts between code points.
- `fitName(previous, next, max, caret?)` — a field's edit held to the limit: the insertion (found by
  the caret, else by the common start and end) is cut to the room left, never the text after it,
  and the caret goes after what was kept; a deletion is never cut. Fields enforce their limit with it through the web's
  `presentation/hooks/use-name-field.ts`, never `maxLength` (UTF-16 units: 50 emoji would stop at
  25), and leave an IME composition alone until it ends.
- Display names: `displayNameToSave` (`models/profile.ts`) — what a profile save sends, else
  `blank` or `too-long` (`MAX_DISPLAY_NAME_LENGTH`, 50).

### models/device.ts
- `DeviceListEntry` carries what another device needs to check the chain JWKS
  → attestation → root key → HPKE key itself (bytes, `null` without), the
  history generation it says it holds, and its approvals as listed — verified
  by each device, never by the list. `DeviceRootVerdict` — the root key's link
  alone, what announcing and approving rest on; `DeviceChainVerdict` adds the
  HPKE key, for sharing the passphrase (`@pinai/crypto`).
- `deviceListKey` — what a review reads of the list as one string: a refetch
  that only changed activity times compares equal.
- `display_name` is the shown name (`chosen_name`, else `automatic_name`); `client` tells the
  app from a browser (`DeviceClient`, `unknown` for a client that never said).
- `deviceRename(draft, device)` — what a rename sends (`IDeviceDirectoryPort.renameDevice`): the
  name as the IdP takes it (`readableName`, `models/name.ts`), `null` for the automatic name
  back (nothing readable typed, or that name), nothing when the shown name would stay, refused
  (`too-long`) past the limit.
  `MAX_DEVICE_NAME_LENGTH` (50) in code points, as the IdP counts; `cutDeviceName` cuts there
  (`cutName`). `renameRefusal` — past `approval_required`: `gone` (`403
  access_denied`, `404`), `invalid` (`400`), `failed`.

### models/device-label.ts + ports/device-facts.port.ts + usecases/e2ee/this-device-label.usecase.ts
- The device names itself: `composeDeviceLabel(facts)` makes the `label` its registration and
  uploads carry (the web's `KeyDirectoryApiAdapter` is given it), so every platform's quirks stay
  on the client. `DeviceFacts` is a union by `client`, one branch a kind of client: `browser` (the
  `User-Agent`, Chromium's hints or `null`), `app` (`ComputerFacts`: the system, the
  computer's model and name, as the desktop app's main process reads them) and `phone-app`
  (`PhoneFacts`: the mobile app's system, phone or tablet, model and the name its owner gave it).
- The desktop app: the model, else the system, then the computer's name in brackets —
  "Lenovo ThinkPad X1 Carbon Gen 9 (alice-thinkpad)", "Windows (alice-pc)", "Linux"; the computer's
  name alone when it holds the model, as whole words ("Alice's MacBook Air"; "iMac" is not in
  "jimac-server"). No word for the kind of device, the
  card's icon says it; `laptop`, `app`. Past 100 characters the computer's name is shortened with
  "…", its bracket kept. `desktopOsOf` — the system the app's `User-Agent` names, for what it
  knows before its main process answers.
- The mobile app: the same rule (`appName`) — the model, else the system, then the name its owner
  gave the phone in brackets, or that name alone when it holds the model, and the model alone when it
  holds that name ("Pixel 9 Pro (Kilian's phone)", "Ana's Galaxy S24", "Android"; "iPhone 15 Pro" for
  an iPhone, which without Apple's entitlement is named "iPhone"); `phone` or `tablet`, `app`.
- A browser: "<browser> on <system>" from the `User-Agent`. Close to the IdP's own reading of one,
  not the same: ChromeOS is named, and Edge and Opera on Android too, where the IdP says Chrome.
  Chromium's hints put an Android model in the system's place (`SM-` codes get "Samsung";
  `mobile` decides phone or tablet) and tell Windows 11 from 10 (`platformVersion` major ≥ 13).
  A browser it doesn't know: on a phone or tablet "Browser on <system>"; on a computer "Web
  client", `unknown`.
- `deviceName` — the name as the IdP takes it: control and invisible characters dropped (the
  IdP's list; joiners kept: emoji), trimmed, cut at 100 code points; `null` when nothing readable
  is left. `readableName` (`models/name.ts`) — the same without the cut: a rename's too.
- `IDeviceFactsPort` — `known()` at once, `gather()` within the platform's time, never
  rejecting, and `late` when the platform didn't answer in time. `thisDeviceLabel` gathers once
  a run, again at the next request after a late answer — kept, its base name would overwrite the
  better one the IdP holds at every request: `now()` is the base until the facts are in,
  `settled()` what is sent.

### models/device-trust.ts
- Who each device trusts, decided by itself (`identity-provider/specs/e2ee.md § 3.9`).
  `KnownDevice` — a device by id and root key: another root key is another device.
- `approvedDevicesBy` — over the `CheckedDevice`s `@pinai/crypto` verified: a root
  chain that verifies, no revocation (listed, or seen before), an approval by the
  generation's approval key or by a device so approved, matched by its id and the
  root key the approval was checked under. Two links at most; none at all from a
  list naming an id twice (`duplicateDeviceIds`), as a lookup by id could pick
  either row. A chain `unsettled` (issuer out of reach, attestation expired)
  decides nothing. Each comes with its `Approver`: a handshake leaves approvals both
  ways, so a counted device is named only when its approval is older than the one back
  (by the listed `created_at`, `CheckedApproval.createdAt`), or there is none back; else
  the approval key. The verdict carries them (`approvedBy`), never the trust rows.
- `actsOnApproval(standing)` — only `holds` decides on approval grounds.
  `DeviceTrustVerdict` carries the generation it acted under (stale once the
  device holds another), who approved whom and the unsettled devices; `undecided`
  decides nothing. `IE2eePort.verdictSnapshot` / `onVerdict` — the last review's, kept
  only while it still acts (a check landing mid-review included), turned non-acting once the
  device no longer holds that generation.
- `judgeDevices` — what an acting review finds and keeps: the approved (itself
  included), the unsettled, every device still unapproved (`arrived` only when it
  appeared after this device's baseline under that generation — a notice's business,
  never the state's), the devices seen and found approved, `before` for the verdict.
  A review under a generation with no baseline takes it: nothing listed then arrives.
- **The baseline** (`deviceBaseline`, the `baselines` and `before` rows; explained once, in
  the model): every device listed as this device starts acting is seen; after a new
  generation of its own (`BaselineIntent`: `start-over` or `replacement`, and the device the
  user refused), the others are kept as from before (`DevicesBefore`) — a replacement's only
  those it had found approved; partners and the refused device apart. `devicesBefore`.
- `judgeLeaf` / `firstToCommitOut` — which leaf goes: a forgery whoever the
  device; an attestation that only expired is warned of and stays; an own leaf
  an acting verdict doesn't approve (`ownLeafStanding`); the unsettled are left.
- `resetSince` / `resetByUnapproved` — a generation past the one held (holding
  none, past the newest seen) set by a device never found approved over the root
  key listed for it now, or attributed to this device when it is setting none.
  `keyChangedUnder` — the key under the generation held changed:
  `approval-key-differs`, or `key-replaced` (salt, check value).
- `TrustEvent` / `trustEventKey` — what stands, keyed by what it is about;
  `handshake-keys-refused`, a handshake peer whose keys the list doesn't show;
  `share-recipient-refused` (a partner the passphrase isn't sealed for: `root-key`,
  `hpke-key`, `attestation`) and `share-refused` (a received share left unused, by the
  check it failed; withdrawn once the device holds the words).
- `HandshakePartner` — a device approved both ways in a code handshake, with the
  root key and HPKE key the exchange gave, never the list's: the `partners` row
  (`DEVICE_TRUST_ROWS`), which 18h shares by.
- `PartnerApproval` — the partner's approval of this device the asker kept as the
  exchange ended, over the root key it held then (`partnerApprovals` row; one per
  partner and signature). `partnerApprovalsOver` — those of its root key as it is now:
  what its leaves carry.
- `unapprovedListed` — the listed rows an `unapproved-device` event stands for, by id
  and the root key listed now (Settings → Devices).

### models/device-roster.ts
- `rosterRows` — the list as every screen reads it, this device marked (`is_current`), a kind the
  client doesn't draw `unknown`. `devicesPane` — the pane: rows not seated with their flags, this
  device (the verdict's when the list doesn't mark it), the from-before heading by the verdict's
  cause, who waits as a screen reader hears it, `listRefused`, "held by N", `uncounted`; the
  `ONLY_APPROVED_*` reasons. `wordsOffers` — the words shown only where current, "Restore history"
  only off them and never under the history-reset banner, "Replace my words" only holding them.
- Settings → Devices' rules, each from this device's own verdict. `waitingDevices` — on an
  acting verdict only, newest first: the rows an `unapproved-device` event stands for, and
  one asking (a request a seat may answer) that no review judged yet; once judged, an event
  or nothing — never one approved, unsettled, failing its chain, seen revoked, or from before.
  `fromBeforeDevices` — the unapproved rows the verdict's `before` names by id and root key:
  "From before you started over" / "…replaced your words", no "waiting for you", no count, no
  toast; the new words' screen names the same (`devices-from-before.usecase.ts`).
  `refusedDevice` — the device the user refused: it waits, counted, "not yours", no code (the
  Door's `answerableRequests` leaves it out too).
  `notCountedApproved` — the instance doesn't count this device approved under its key in force
  (`IE2eePort.approvedAsTheInstanceCounts`: the approval rule over approvals verified under the
  stored approval key — what the instance refuses, never trust): "Clear history backup" and "Sign
  out other devices" withheld; no key, or unknown, nothing. `revokeWithheld` — the same, and
  "Revoke" withheld only on a device the instance counts approved. `mayRename` — the pencil:
  Revoke's rule (the IdP's `may_rename` is `may_revoke`), never on a revoked device.
  `holdsCurrentWords` (the words shown, else "Restore history"); `holdsHistory` /
  `historyHolders` — on an acting verdict, a device it approves that says it holds its
  generation. `approverOf` — over the root key listed now; `approvedByWording` — "this
  device", a label, "your 24 words".

### models/admission.ts + check-admission, gate-this-device, register-identity
- **No way in without approval** (`identity-provider/specs/e2ee.md § 3.6`), **and no lockout
  over a reset the user didn't make**: `keptWordsCause` — a device whose words gave an older
  key of the account (`held`), its standing a mismatch, is in (`by: "kept-words"`, with its
  cause: `reset-by-unapproved`, or `unknown-change` for a key replaced, gone back or
  relabelled, an approval key swapped, a generation said to be its own — `ResetSetter.self`)
  unless a device it found approved replaced the words (`replacedOn`'s rule,
  `PartnerFacts.setter` from `IE2eePort.resetSetter`); a setter it can't tell counts as
  unapproved. In, it acts on nothing — only `holds` acts —, saves nothing (the mismatch stops
  uploads) and refills KeyPackages; `keptWordsReset` — its cause and the setter to refuse.
  An attacker with the password can't push the user's devices out again and again.
  `deviceAdmission(standing, partners)` — in by the passphrase (`holds`), by a partner (first:
  approved by code, no reason comes back while its share is late), by its kept words, or by a
  handshake partner (`CheckedPartner`) listed unrevoked (nor seen revoked) under the
  root key the exchange gave, at the generation this device's own check stood on
  (`no-passphrase` carries it, never below the newest seen), one of its `by: device`
  approvals verifying over this device's current root key under that exchanged key
  (`IE2eePort.checkHandshakePartners`). A mismatch other than a start over elsewhere
  (`resetCause` `unknown-change`: rollback, relabel, a key changed under its generation)
  is a lie this device caught: no partner decides it. Out too from a list naming an id
  twice. A non-holding device's best judgement: the acting devices verify chains
  themselves before adding or sharing. `needsPartners` — the list is read only then.
- `approvedHere(admission)` — approved under the key in force as this device last found itself:
  in by its words or its partner, never by kept words: the second factor's offer
  (`mayTurnOnSecondFactor`: any device before a key, else only an approved one;
  `second-factor-approval.usecase.ts` reads the recorded standing and admission, and the screens
  let the IdP decide when it can't be read). Never what hides a start over prompt: that is the IdP's
  answer.
- `replacedOn(standing, setter, devices)` — the reset page after a newer generation: the setter's
  label when this device found it approved (`IE2eePort.resetSetter`), else `null` ("another device").
- `decideGateRoute` — a pending key or `no-key` → `setup` (`pendingKeyRoute`, the first rule alone,
  for a page outside the gate); in → `app`; out with a
  `mismatch` → `reset` (a replacement by a device found approved, or a device that never
  held words seeing the key go back), else `new-device`. `routeRechecks` — a route change re-checks
  at most once in 30 s, never while a check runs; `forcesRecheck` — `reset-by-unapproved`,
  `key-replaced`, `approval-key-differs` re-check at once; `withdrawalRechecks` — one of them
  withdrawn too, unless a pending key written in the last `PENDING_KEY_FRESH_MS` waits.
- `checkAdmissionUseCase` — one key read (the standing's), the device's own approval made again
  when it holds the key without it (`tryApproveHeldWords`), the list only when partners
  count, the setter read after a newer generation; the admission recorded
  (`IE2eePort.recordAdmission`). `gateDecisionUseCase` — the route, `reset` and `offline`
  (`GateDecision`); `gateThisDeviceUseCase`, its route alone —
  a pending key goes to setup unchecked; an IdP out of reach (`isUnreachable`) decides
  on the recorded standing and admission, so a device let in, by its words, a partner or its
  kept words, reloads offline; any other failure, or nothing recorded, is thrown.
- `OnboardingGate` (`onboarding-gate.usecase.ts`, shaped like `SessionKeeper`) — the gate for one
  signed-in account, every client's: `probe()` wipes a device bound to another account first
  (`wiped`: the platform starts afresh), then answers `gateDecisionUseCase`'s decision as a
  `GateVerdict` (`in` with its `reset`, `go` to a route, `failed`); once in, `watch(onVerdict)`
  re-checks at once on the trust events `forcesRecheck` names (those replayed as it subscribes
  skipped) and on their withdrawal (`withdrawalRechecks`), and `recheck(force)` when the platform
  asks — unforced, `routeRechecks`' spacing. The newest check decides; one that fails changes
  nothing and answers `failed`; none is delivered after `close()` or a sign-out
  (`session()` → `null`). `RecheckOutcome`: `checked`, `offline`, `failed`. When to call it and
  what to show are the platform's (the web's `useIdentityOnboardingGate`).
- `ThisDeviceStart` (`this-device-start.usecase.ts`) — `startThisDeviceUseCase` once per load (the
  page's, the app's), one run at a time: settled once linked with its words checked, or refused by
  the IdP (an `IdpError`: a revoked device); `device_mismatch` signs in afresh; anything else — the
  IdP out of reach — is tried at the next `run()`. A failed registration or history-key check is
  warned of.
- The onboarding pages' sequences, over the functions they're given (the bootstrap, the gate's
  route, the restore from words, the restore due, signing in again), each answering what the
  screen shows: `setUpFirstDeviceUseCase` (`set-up-first-device.usecase.ts`, `SetupOutcome`) —
  the first device's words once the IdP took them, a start over's new words first, a key set
  elsewhere → `go` the gate's route, a pending key written moments ago → `retry` after
  `PENDING_RECHECK_MS`, offline the first generation's words kept (`firstWordsShownOffline`);
  `typeWordsUseCase` (`type-words.usecase.ts`, `TypedWordsOutcome`) — the screen's setup awaited,
  the words checked, kept, the history restored (`refused` with the reason, `kept` with the
  restore's count or failure).
- `ShareWait` (`share-wait.usecase.ts`) — `AwaitedShare` read on its backoff while a `Visibility`
  says the app is in front (a page's visibility, an app's state), at once when it comes back;
  `device_mismatch` ending the wait signs in again, any other end is warned of.
- The new-device and reset page (`models/restore-page.ts`, its `RestoreVariant` and `RestoreTab`):
  `offersWayIn` (never on a reset no start over explains), `offersStartOver` / `shownTab` (no Start
  over for a device already in), `listensForShare` (set up, lacking the words, no start over or new
  words holding the page), `openingTab` (a request of this device's waiting, matured, cancelled or
  superseded opens Start over), `shareRefused`. `enterRestorePageUseCase`
  (`enter-restore-page.usecase.ts`, `RestorePageEntry`) — as it opens: a pending key → `go` setup, a
  start over's new words, else the device set up (`onDeviceReady` at once), then whether it is in
  and lacks the words, with a reset's cause and, after a newer generation, the device found approved
  that set it — named (`replacedOn`) and refused; the reset page sends a device let in back `home`;
  an unknown change the gate recorded is said at once (`onEarlyCause`).
- `registerIdentityUseCase` publishes KeyPackages (`IE2eePort.register`) only once in,
  and answers the admission; a flow that has just decided it (`bootstrap-first-device`,
  `restore-history-from-passphrase`) passes it in, recorded, not read again. Paths: the
  first device after its self-approval, typed words after the approval, a code once the
  list shows the partner's approval (`ApprovedEntry`).

### models/approval-handshake.ts + ports/approval-relay.port.ts + usecases/e2ee/approval-handshake.usecase.ts
- The code handshake (`identity-provider/specs/e2ee.md § 3.10`); its bytes and
  crypto are `@pinai/crypto`'s, reached through `IE2eePort` (`startApprovalHandshake`
  → `ApprovalHandshakeSession`, `checkHandshakePeer`, `signDeviceApproval`,
  `approvesThisDevice`, `rememberHandshakePartner`).
- **A new code without the user** only when nobody answered the last one and its
  10 minutes ran out on this device's clock (`renewsByItself`): § 2 promises each
  of the instance's guesses costs the user an action. The relay's `expires_at`
  never counts — it can shorten it.
- `approvingDevices(devices, thisDeviceId)` — where a code shown here can be typed: the account's other devices,
  unrevoked, by their shown name ("A device" without one), kind and client.
- Rules: `mayAsk` / `mayAnswer` (holding the words **settled**: approved and the
  generation reported, so the asker finds it listed at the current one); `canonicalId`
  (lowercase UUIDs, else none);
  `answerableRequests` (another device's, **unanswered**, not set aside, none
  unless acting — no clock of this device's judges them); `closedMeans`;
  `relayRefusal`, `isTooManyRequests`, `isRefusedForGood` by status and code;
  `peerAgainstList` (a list naming an id twice decides nothing); `failureShown`
  / `noteForNext` for the Door; `pollDelay` (3 → 6 → 12 → 30 s, 5 min after a
  `429`); `nextRequestAt` (8 an hour, under the relay's 10).
- `HandshakeRun` — one side of one exchange. The asker marks itself `answered`
  as soon as another device posts; its `deadline` is its own clock's. `poll`
  checks the deadline before any call. The answerer keeps the asker, then
  approves it — an ambiguous failure posted again (`204` to a repeat), one
  refused for good ending the run — then closes. The asker approves back only
  once the list shows that approval verified under the key the exchange gave.
  The asker keeps the answerer's approval of it with the partner
  (`rememberHandshakePartner(partner, approval)`): its leaves carry it from then on.
  The answerer times out (`ANSWER_TIMEOUT_MS`); `cancel` and an answerer's
  `abandon` after it took part end the request. The session's secrets go when it
  settles; the last token held still closes after a sign-out. Approved, the answerer
  tries sharing at once when `HandshakeDeps.sharing` is wired (§ 3.11) — nothing goes
  until the asker approved it back; the `device_approved` refetch and the sync share then.
- `ApprovalAsking` — the asking page: `tick` one at a time, `nextDelay` for the
  next, `mayAsk` checked before each open, the hourly budget passed in so it
  outlives a remount; `stopped` (a code that went otherwise) waits for `again`;
  `stop({ keepalive })` ends the request. `setOnScreen(false)` — the page shows
  another way: the code open stays, the same on the way back (a new one each time
  would give the instance more guesses, use up the hour's and prompt the other
  devices again), and none is asked for until `setOnScreen(true)`, one run out
  meanwhile included.
- `ApprovedEntry` — the asking device once approved: `registerIdentityUseCase` until it
  is in, `nextDelay` 2 → 4 → 8 → 15 → 30 s (`enterDelay`), `waiting` past
  `STILL_WAITING_AFTER_MS` (20 s: the approving device hasn't finished), `refused` only on
  `endsTheWait` — `device_mismatch` (the page's to sign in again) or a revoked device; any
  other refusal is waited out.
- `ApprovalAnswering` — one run at a time, shared by the Door and Settings → Devices'
  waiting seats: unanswered requests, its own run kept whatever the list says, an older
  read dropped, a code tried once — its exchange begun — never tried again (`usedCodes`),
  one tab per request (`AnswerLock`), a request this side took part in never offered again,
  `not-acting` and `taken` acted on. `snapshot` is the Door's, `null` while a seat holds the
  run; `seats` (`SeatsView`): what a seat may answer (the Door's set-aside included, shown
  before this device settles), the request the Door holds, the seat's run, `busy` (an answer
  on its way — an explicit flag, cleared whatever the answer did —, a run working, the Door
  holding one) and `unsettled`. `showSeats` — the pane is up: the Door starts nothing, its
  unanswered request moves to its seat; `answerAt` — a seat answers through the same run;
  a wrong code's next request stays in the seat. `leaveSeat` — the pane went: a run under way
  (or a code waited for, unless set aside) goes on at the Door, a settled one goes, and the
  Door picks again. `summon(device)` — the Door called for a device (a new device's notice): its request shows, one
  set aside included, and only its own until `dismiss`; with none yet, `summons` (`DoorSummons`) is what the Door waits
  for; `unsummon` — that device came in another way or went. `seatAnswer` (`models/approval-handshake.ts`) — what a seat offers: its
  run, the Door's, its newest open request, or nothing. Errors the flows swallow go to
  `HandshakeContext.report`.

### models/approval-door.ts + models/waiting-seat.ts + models/approval-wording.ts + usecases/e2ee/answering-runtime.usecase.ts
- What the Door and a waiting seat show, for every client: `doorState` (open, waiting for a summoned
  device, the device named — `shownDeviceName`, "A device" without one), `doorTitle`, `doorCanApprove`;
  `seatState` (a refused device offered no code, "asked N ago" else "paired <day>" or its activity,
  the hold while this device's words aren't settled, Not mine until an exchange works), `seatCanApprove`.
  Dates through the platform's `day(iso)`: `activityLabel` (`models/device.ts`) takes it too.
- `failureWording` / `refusalWording` / `UNREACHABLE_LINE` — the lines both apps say. `askedLine`
  (`models/relative-time.ts`), `instanceHost` (`models/instance.ts`), `passwordAdvice`
  (`models/instance-admin.ts`) likewise. Lines that differ by platform on purpose stay there (a
  start over refusal's "Reload" / "Restart", "Settings → Devices" / "›").
- `arrivalToTell` (`models/device-trust.ts`) — an `unapproved-device` that `arrived`, told once a run:
  the web's toast, the phone's Door.
- `AnsweringRuntime` — keeps an `ApprovalAnswering` current with only the platform's timers: the
  first read and its backoff, `reconnected()`, every `SUMMONS_REFRESH_MS` while summoned, a chained
  poll on `pollDelay` while the Door's or a seat's exchange works; `stop()` dismisses.

### models/bytes.ts
- `sameBytes`, `hexOf`, `base64Bytes` (a wire ciphertext, `null` when it isn't base64), `bytesBase64`
  (a ciphertext for the wire) — the models' and use cases' byte helpers: the lint boundary keeps the
  domain off `lib/`.

### lib/one-at-a-time.ts
- `oneAtATime` — one run at a time; the calls made meanwhile are one run after it, with
  the latest arguments, answering them all. The fanout's sync and the page's one accept of
  a key share (`apps/web/src/presentation/_libs/accept-share.ts`) go through it.

### lib/contract.ts
- What the contracts share (`@pinai/mls/contract`, `@pinai/crypto/contract/storage`): the
  runner — `runScenarios`, one after the other, each timed, a failure stopping none;
  `summaryLine(label, …)`, the line the mobile app's check scripts wait for — and the
  assertions (`check`, `same`, `refused`, `alike`). Plain TypeScript, so a phone plays them.

### lib/attachment-cache.ts
- `AttachmentCache` — the attachments an app opened, decrypted, by id: downloaded and opened once however
  many ask, past a budget the least recently used let go but never one held on screen, all of it on
  `clear` (an account change), a load under way included. `AttachmentUrls` is how a platform shows bytes:
  the web's object URLs, the phone's `data:` URIs. `put` — plaintext the app holds already (the phone's photo
  it just sent) shown without a download; never over one opened or opening.

### lib/bytes.ts
- Base64 ↔ bytes, `base64url` for JWS/JWK and padded `base64` elsewhere
- In the domain because base64 is the wire format for every binary field the
  protocol carries, so decoding it is part of speaking the protocol rather
  than a detail of any one transport. Three packages need it.
- `atob`/`btoa` are two of the four globals this package assumes
- `decodeBase64(value, length?)` — the one safe decode for what the wire hands
  over: `null` for what isn't base64, or isn't that long

### ports/key-directory.port.ts
- `IKeyDirectoryPort` — the IdP key directory + MLS Delivery Service as the
  E2EE core needs it: register the device, claim key packages, post commits
  (each with its GroupInfo) and welcomes, read a group's newest GroupInfo
  (`getGroupInfo`, `null` while it has no group)
- Plus the wire DTOs (`CommitView`, `WelcomeView`, `IdentityKeysResponse`,
  `RegisterDeviceResponse`), base64 already decoded to bytes
- Lives here, not beside its REST implementation, so the crypto core does not
  have to depend on the HTTP client that happens to implement it today

### ports/key-value-store.port.ts
- `IKeyValueStore` — durable opaque byte blobs in named collections; the
  smallest thing that can carry the E2EE store
- Bytes, not arbitrary values: that is the intersection of what IndexedDB,
  SQLite and MMKV can all hold. The device key genuinely cannot be bytes,
  which is why it is a separate port rather than another row here.
- Async throughout, like the MLS engine, because async wraps sync and not
  the reverse

### ports/account-storage.port.ts
- `IAccountStoragePort` — which account's device storage is open. Device
  state is kept per account, so a second account signing in on the same
  device keeps both instead of erasing the first
- `switchTo` may not return: on the web the storage is chosen at page load,
  so switching reloads

### usecases/e2ee/open-account-storage.usecase.ts
- Switches to the signed-in account's storage unless it is already open
- Run by the route guard before anything reads device storage — the
  authenticated layout's hooks read it as soon as they mount

### models/file.ts
- `LocalFile` — `{ name, mimeType, bytes }`, what the domain needs to send a
  file somewhere. The browser has `File`, React Native's pickers return
  `{ uri, name, mimeType }`, and neither can be named here.
- `bytes` is eager, not a lazy reader: E2EE reads every attachment in full to
  encrypt it, so a streaming interface would promise something we never do.
- Conversion lives at the edges — `presentation/_libs/local-file.ts` on the
  web.
- `preview` — an image's size and blurhash when the platform already has them
  (the phone, which reduces a photo by a uri and never decodes the bytes it
  reads): the upload sends it and asks no probe.

### ports/device-key.port.ts
- `IDeviceKeyPort` — at-rest `seal` / `open` bound to this device, plus
  `SealedBytes`
- Exposes **operations, never the key**: the web's non-extractable
  `CryptoKey` and a device's Keychain reference cannot both be named in
  shared code, and a port returning a key handle would force one on the
  other
- What it seals never leaves the device, so implementations need not agree
  on a format — unlike the protocol-level crypto, which must
- `ready()` loads the key, minting it on first use, and rejects when it can't
  be read — never minting over one that exists. A storage calls it first, to
  tell a failed read from a row the key can't open

### ports/attachment-crypto.port.ts
- `IAttachmentCryptoPort` — per-attachment AES-256-GCM seal/open. Protocol
  visible: the key, nonce and AAD travel to the peer in the MLS body, so
  every implementation must agree byte-for-byte.

### models/image-preview.ts + ports/image-probe.port.ts
- An image's `width`, `height` and `blurhash` ride in its `AttachmentBlobKey`, inside the
  encrypted body: the receiver lays the image out at its size and shows the blur before it
  loads. `IImageProbePort` reads them on the sender's platform;
  `uploadEncryptedAttachmentUseCase` asks it beside the sealing, a failure costing only the
  preview.
- `imagePreviewOf(key)` — the only way to read them, because a peer wrote them: a size whole and
  within `MAX_IMAGE_SIDE`, or no preview at all; a blurhash of base 83 whose length its first
  character gives, or none, the size kept. A key sent before these fields has no preview.
- `isImageAttachment(attachment, key?)` — by the type its key carries: the IdP holds every attachment
  as `application/octet-stream`.

### usecases/auth/startLogin.usecase.ts
- `prepareLoginUseCase` — discovery, PKCE verifier + challenge (S256) and
  random state/nonce via `IPkcePort`, the scratch space in `IAuthSessionStore`,
  and the platform's appearance hints; resolves to the `/authorize` URL
  without going there, so the landing can show its hand-off first
- `startLoginUseCase` — the same, then hands control to the IdP via
  `IAuthNavigationPort` (the route guards' silent re-auth)
- `LoginOptions`: `reauthenticate` asks the password again (`prompt=login`) for
  a sensitive action, and marks the flow (`reauthenticating`) so a cancel comes
  back signed in; `returnTo` replaces the current location as where to come back

### usecases/auth/handleCallback.usecase.ts
- Reads `code` or `error`, and `state`, from URL params
- Validates `state` against the `IAuthSessionStore` (CSRF protection) before
  trusting either
- An `error` ends the flow: the scratch space is cleared but for `idp_url`
  (the landing offers it again), and the result is `cancelled` or `refused`
- A `code`: `IAuthPort.exchangeCode` then `fetchUserInfo`, the scratch space
  cleared (keeping `post_login_redirect` for the caller), `signed-in`

### models/instance.ts + ports/instance.port.ts + usecases/instance/
- What the landing knows of an IdP before any sign-in. `instanceAddress`
  turns what was typed into an origin (a bare host is `https`, a loopback
  one `http`; a host needs a top-level name or a port); `displayAddress`
  writes it back.
- NodeInfo, the fediverse's self-description: `INodeInfoPort` reads
  `/.well-known/nodeinfo` and the document it links to (2.1, else 2.0 —
  `nodeInfoHref`); `parseNodeInfo` takes the name, the account count and
  `openRegistrations`, and only from `software.name` = `pinai`;
  `describeInstance` is the landing's `✓ resolved · …` line. `instanceResolution(input,
  resolved)` — what is known of the address typed, for every client to word: `pending` (nothing
  typed, or NodeInfo not answered for that origin yet), `not-an-address`, `not-pinai`, `resolved`.
  `resolve-instance.usecase.ts` chains them.
- `IRecentInstancesPort` — the instances this device signed in to, as
  origins; `parseRecentInstances` / `addRecentInstance` keep 3, newest first,
  once each. `rememberInstanceUseCase` runs when a callback succeeds.
- `ILastInstancePort` — the origin last submitted on the landing (Continue),
  what the field starts with short of an arrival. `rememberChosenInstanceUseCase`
  writes it before the sign-in starts, so a failed one keeps it;
  `loadLastInstanceUseCase` validates what it reads.
- `instanceArrival(asked, signedInTo)` — the app opened on `?instance=`:
  `none` (no address), `here` (the instance it signs in to: on to the app) or
  `pick` (the landing, filled in; `leaving` another instance). `sameInstance`
  compares authorities, `host[:port]` of `instanceAddress`, never the strings:
  `http://` and `https://` name one instance. `arrive-at-instance.usecase.ts`
  (in `usecases/auth/`) drops the other instance's session through the
  platform's token store and an injected `dropSession`, and is ignored where
  `browserSession` is false: no link opens the desktop app.

### models/gif-search.ts + usecases/instance/gif-search-key.usecase.ts
- The GIF picker's Klipy key is the signed-in instance's, handed out in its NodeInfo
  (`metadata.gifs`, `nodeInfoKlipyKey`), and no one else's: the desktop app has no deployment of
  its own, and the web app's host is not the instance's admin. No key, no picker. `klipyKey`
  admits what the IdP does: the key goes into a URL path.

### models/instance-admin.ts + ports/instance-admin.port.ts
- Settings → Instance, an admin's panel on open and invite-only instances
  alike (`managesInstance(admin, info)`). `managesRoster(info)` — the members,
  invitations and reset links, only on an invite-only one (NodeInfo
  `openRegistrations: false`): on an open one people sign up and reset their
  passwords themselves, and the IdP refuses to invite.
  `managed-instance.usecase.ts` reads NodeInfo for an admin only.
- `InstanceIntro` — the name and description as written, `null` for the
  IdP's default (the domain, no description). `introDraft` is what a save
  would send: trimmed, a blank field `null`, counted in code points as the
  IdP counts characters (`.length` counts an emoji twice), and the fields past
  `INTRO_LIMITS` (40, 90). `introPreview` — how the sign-in pages read it.
- `IInstanceAdminPort` — `/api/admin/*`: the name and description (`PUT`
  answers the text saved), the members, the open invitations, making and
  revoking one, a member's reset link. A link's token is in the answer that
  made it, never in a list: the client can't show it twice.
- `InstanceMember` names a member by display name only — the IdP never
  sends a handle or an address. `offersPasswordReset` — not to an admin,
  who recovers through `ADMIN_EMAIL` / `ADMIN_PASSWORD`. `memberActivity` —
  online, seen (a session's last use), or signed out everywhere.
- `passwordChange(info, admin)` — how to change a password someone else has: "Forgot password?" on
  an open instance, an admin's reset link on an invite-only one, where the instance is run for an
  admin there; `unknown` before NodeInfo answers.
- `refusedAsNonAdmin` — every admin route's `403`. `revoke-invitation.usecase.ts`
  takes a `404` as `gone` (used, expired or revoked meanwhile): the row leaves
  the list either way.

### models/relative-time.ts
- Times as the screens word them: `formatLastSeen` ("3 days ago") and
  `expiryWording` ("expires in 7 days", rounded up as the IdP's invitation
  page does, or "expired"). Both answer `null` for a date they can't read.
- `dayDividerLabel(date, now)` — a conversation's day separator: "Today", "Yesterday", else the date in
  the reader's locale.

### usecases/auth/logout.usecase.ts
- Clears the local session via an injected `clearSession` callback
- Hands control to the IdP `/logout` endpoint with a `post_logout_redirect_uri`,
  both supplied by `IAuthNavigationPort`

### models/dm.ts
- `mergeMessageHistory(cached, history)` — the one rule for folding REST
  history into a cached timeline: dedupe by id (the cached copy wins, it is
  the decrypted one), then order by `createdAt`. History is not "always
  older": the timeline cache is persisted, so a message sent while this
  device was away comes back through history and is the newest of all.
  Generic over `TimelineEntry` so each client keeps its own message shape.
- `Decryption.undecrypted` marks a peer's message this device couldn't
  decrypt, cached as a placeholder. The decrypted copy of it, from history or
  live, takes its place and keeps what only the cache knew (its reactions) —
  in `mergeMessageHistory` and `addToTimeline`, the live push. A failed
  decrypt deletes no key, so history tries it again.
- `Decryption.editOnly` marks a copy read from its last edit alone (`models/received-message.ts`):
  never decrypted again — the edit was read —, it gives way to a whole copy, the archive's, as a
  placeholder gives way to it. A whole copy no edit reached is the first text: the edit's text stays
  on top of it.
- `findConversation(list, ref)` — what a route param names: a conversation
  id, or a peer's address, which designates the 1:1 with them only. A group
  carries its first member's address too, so a plain address match would open
  the group instead of the private conversation.
- `startsConversation(ref)` — a ref the list doesn't hold opens a new 1:1 only
  when it is an address. A group id never does: a group the user isn't in
  shows as unavailable instead of minting a conversation for it.
- `interleaveTimeline(messages, events)` — a group's changes between its
  messages: the messages keep their order, each change goes before the first
  message from after it. `inTimeOrder` — the lines from several sources as one,
  in time order.
- `startsRun(previous, message)` — a message shows its author and time when it starts a run: the first
  of a day or after a group's change (`previous` null), another author's, or past `SEQUENCE_GAP_MS`
  (5 minutes) after the last.
- `SendStatus` — an own message's lifecycle. `failed`: the IdP never accepted
  it, retried in place. `undelivered`: the IdP stored it but couldn't reach the
  recipient's IdP; the row stays as the record of that attempt and the retry
  goes out as a new message (`resent` then hides the retry).
- `SendState.failure` — `no-device` when a DM's first send found no device of the recipient's to reach
  (`KeyPackageUnavailable`: none published, or none that verifies); `undeliveredHint` says so instead of the usual
  guess, and a retry forgets it.
- `applyFederationStatus(message, federationStatus, at)` — the IdP's delivery
  outcome (`dm_delivery_failed` live, `federation_status` from history)
  overrides the client's status: the IdP never retries, so it is final.
- `UNDELIVERED_DM_HINT` — one line under every undelivered 1:1 message, whatever stopped it: the sender
  must not tell a block from a contact setting or a server that didn't answer.
- `awaitsResend(message)` — whether an own message still offers a retry. `canResend(message)` —
  whether it can be sent again at all: not without its plaintext (another device's echo holds the
  placeholder).
- `settleByEcho(message, at)` — an own message's echo: the IdP stored it, so a copy
  still `sending` or `failed` was sent.
- `settleStaleSend(message, now)` — a send `sending` for longer than
  `SEND_TIMEOUT_MS` becomes `failed`: a page closed mid-send leaves it
  `sending` in the cache. Every DM goes out over `POST /api/dm`, whose answer
  settles it; the WebSocket only carries the echo.
- `reconcileOptimistic(optimistic, confirmed)` / `resentCopies(messages)` — the
  `resentFrom` link from a resent copy to the undelivered message it replaced
  survives reconciliation, and is looked up the other way for "Sent again at".
- `reconcileSent(list, clientId, confirmed)` — a send's confirmed copy (its
  answer, or its echo when that comes first) takes its optimistic copy's place;
  with that copy gone it is appended, unless the other one brought it already.

### models/conversation-list.ts
- `conversationRow(summary)` — a row of the list as every client names it, from
  `GET /api/dm`: a DM by its other member, a group by its name, else its
  members'. `members` leaves the user out, so `memberCount` adds them. The looks
  (avatar, colour, presence) are each client's.
- `lastMessagePreview(messages, me)` — only from what this device holds
  decrypted: the IdP holds ciphertext.
- `groupFact(row)` — a group's line where a DM previews its message: "3 members", "no longer a member".

### models/user-settings.ts + ports/user-settings.port.ts + usecases/user-settings/
- Two scopes. `AccountSettings` (`appearance: { family, motif }`,
  `notifications: { muteAll, muteAllUntil, mutedConversations }`) follow the account to
  every device; `DeviceSettings` (`mode`) stay on the device.
- `ModePreference` is `system | dark | light`; `resolveMode(preference,
  systemPrefersDark)` gives the painted `ThemeMode`. A theme is the pair
  `family-mode` (`themeId`) — each palette re-specifies its light values.
- `parseAccountSettings` / `parseDeviceSettings` validate a stored value field
  by field; `mergeAccountSettings` applies a partial change per section.
- `IUserSettingsStorePort` — this device's store: its own settings plus its
  copy of the account's, raw on read. `load-user-settings` parses both;
  `update-account-settings` merges and saves; `update-device-settings` saves.
- The copy tracks **which sections** are unsynced, and a push sends only
  those. The IdP replaces each section it is sent, so a whole-document push
  from a device with a stale palette would undo a mute made elsewhere, and
  the other way round. A copy saved before sections were tracked
  (`synced: false`) reads as an unsynced `appearance`.

### models/mute.ts
- `isMuteAllActive(notifications, now)` — "mute all" with a `muteAllUntil`
  (epoch ms) lifts once it passes, on every device, with nothing written;
  `null` lasts until unmuted. `notificationsAt(notifications, now)` is the
  settings as they apply then: what `useNotificationSettings` hands out,
  read against a clock the provider ticks when the mute lapses.
- `isConversationMuted(notifications, id)` — muted on its own, or everything
  is. The conversation menus (`useConversationMute`) read
  `mutedConversations` directly instead, so "Unmute" never shows for a mute
  only "mute all" imposes. A friend's menu mutes the private DM with them
  (`findConversation` by address).
- `setConversationMuted(notifications, id, muted)` — idempotent toggle.
- `shouldPingForMessage(notifications, id, myStatus, senderBlocked)` — the
  incoming-message sound: silent in DND, in a muted conversation, or from
  someone blocked. A muted conversation also gets no server-strip bubble, but
  keeps its unread pill in the list.
- `pingsAgain(lastPingAt, now)` — pings within `PING_SPACING_MS` (420 ms) of the
  last ring once, so a burst (a reconnect catching up) is one sound.
- `ports/notification-sound.port.ts` — `INotificationSoundPort.playDmReceived()`:
  the sound itself, Tō‘ere, is each platform's (`apps/web/src/adapters/sound/`).

### models/attention.ts + ports/app-badge.port.ts
- The count in the window's title and on the app's icon starts from the
  numbers the UI already holds — the sidebar's unread, the bell's — rather
  than counting messages, so the three never disagree. It drops what the user
  chose not to hear (a muted conversation, "mute all") and, by its own rule, a
  group the user was removed from: the sidebar may still show that pill, but
  nothing there waits for them.
- Being read (`isBeingRead`) is open **and** on an attended window: a message
  in the open conversation of a hidden or unfocused window counts as unread
  (`countsAsUnread`), and the IdP isn't told until the user is back
  (`settleIncomingReadUseCase`, `markConversationReadUseCase` — the list read
  again only once the marker landed, or it would still count the messages).
  Opening a conversation reads it through its history `GET`, so
  `openConversationUseCase` reads the list again once that answered.
- The bell's read mark is the ids seen at its last opening, not a count:
  accepting or declining a request takes it out of the list, and a count would
  then hide the next one to arrive.
- The badge is a port because only the desktop app has an icon of its own; a
  browser's tab has the title alone.
- `APP_TITLE` — the name the title and the desktop tray's tooltip count on, one
  constant for both apps.

### ports/keep-running.port.ts
- Whether closing the desktop app's window keeps it running. A port, like the
  badge, because only the desktop app has a window to close; the web's IoC
  gives `null`, so the setting is absent rather than a switch that does nothing.
- `comesBackBy` comes with it from the platform (the tray, the Dock, launching
  again where no tray shows): only the main process can tell a GNOME session.

### models/block.ts + ports/privacy.port.ts + usecases/privacy/
- The IdP enforces blocks and the contact setting; the client only keeps
  what still reaches it quiet. A group message from someone blocked arrives
  (the group is shared), so it gets no ping, no live unread and no typing —
  `countsAsUnread`, `shouldPingForMessage`. The IdP leaves them out of
  `unread_count` already.
- `blockedAddresses` keys the list by address and `isBlocked` takes either
  form, since the WebSocket names people by actor URI and the UI by address.
- Unblocking restores nothing: a friendship the block ended stays ended.

### models/profile.ts + usecases/user/get-profile-card.usecase.ts
- `ProfileCard` — `GET /api/profiles?actor=`, what the IdP shows the viewer of
  another account: pronouns, bio, `friends_since`. `IUserPort.getProfileCard`
  reads a `404` as `null`, an account elsewhere the viewer shares neither a
  friendship nor a conversation with — the card then claims no friendship
  instead of failing.
- `pronounsLabel` — "he / him", "she / her", "non-binary", as the profile
  editor offers them.

### A user's devices bring each other into their groups
- `devicesToAdd(present, me, verdict)` (`models/group.ts`) — the devices an
  acting verdict found approved that no verified leaf (`present`) stands for
  under that root key; none when the verdict doesn't act.
- `sync-own-groups.usecase.ts` — every conversation caught up
  (`IE2eePort.catchUp`) and its own leaf made current (`refreshOwnLeaf`, whose
  failure still lets the siblings be added); then the device list read again
  (`IDeviceDirectoryPort.listDevices`) and reviewed (`reviewDevices`), after
  the catch-ups, so an add they brought is judged on a list as new; then in
  each group the untrusted leaves committed out (`removeUntrustedLeaves`, given
  `reviewAgain`: the list read once more before the first own leaf goes on
  approval grounds, that review used from then on) and the approved siblings
  added (`addOwnDevices`). Runs with no conversation too. Names what failed,
  for `DeviceFanout` to report. `unclaimed` — approved siblings no KeyPackage
  could be claimed for (a device approved with the code publishes only once in, after
  the approvals that start the sync, and its upload starts none): run again
  after `unclaimedRetryDelay` (5 s → 15 s → 60 s → 5 min, then every 15 min) while any
  is left. With `sharing` wired, an
  acting review shares the passphrase over the list it read, after the adds
  (`shareFailure`).
  See `identity-provider/specs/e2ee.md § 6.2`, § 3.9.
- `device-fanout.usecase.ts` — `DeviceFanout`, when that sync runs, every client's: once the
  platform holds a device list (`devicesListed`), at each change of `deviceListKey` — a refetch
  that changed nothing runs nothing —, of the conversation ids and on a group held; the unclaimed
  retry. The sync is handed in, kept one at a time for the whole app (`lib/one-at-a-time.ts`): a
  fanout mounted again never syncs beside the last one's. The list is the platform's to read
  (`refreshDevices` after a registration; `device_joined`, `device_approved` on its socket).

### models/conversation-join.ts + usecases/e2ee/join-conversations.usecase.ts
- A device holding no group for a conversation of its list joins it by itself, by
  external commit (`identity-provider/specs/e2ee.md § 6.14`). The rules:
  `conversationsToJoin` (the list but what it holds and the groups the user was
  removed from); `siblingOnline` / `siblingWait` — another device approved (the
  list's word: it only decides a wait), unrevoked, signed in and used within the
  hour (`SIBLING_ACTIVE_MS`: the list knows a session's last sign-in or renewal,
  every 48 minutes in an open app) is left what remains of a minute
  (`WELCOME_WAIT_MS`) to add this device by Welcome; `joinStanding` — what the
  group's tree says: `join` (the account's devices there, not this one),
  `welcome-due` (a leaf names this device: its Welcome is on its way — a minute,
  then the join goes over it), `not-added` (no device of the account: a member's
  add brings it in, never a join); `joinFailure` — `epoch-lost` (`409`), `refused`
  (for good: `403`, `404`, `400`), `not-yet` (`device_required`, `401`, `408`,
  `429`), `unanswered` (no answer, `5xx`: the commit may be in); `joinRetryDelay`
  (5 s → 15 s → 60 s → 5 min, then every 15 min); `MAX_JOIN_CONFLICTS`.
- `IE2eePort.joinConversation` is the protocol (`@pinai/crypto`), answering a
  `ConversationJoin`; `ensureGroupExists` throws `GroupToJoin` where a group is
  there to join.
- `ConversationJoins` — the page load's coordinator: `sync` (at start, on
  reconnect, when the list changes: nothing sent while none is missing), one join
  of a conversation at a time, the sibling's minute from when it was found missing,
  the Welcome's from when the tree first named the device, a failure tried again
  on `joinRetryDelay` (waiting sends with it), a refusal for good kept for the page
  load; `onGroupHeld` settles a conversation whoever brought the device in.
  `whenIn` — what a send waits on: `in`, `no-group`, or the refusal.
  `enterConversationUseCase` — before a send (`MessageSends`): in, or a DM founded while it has no
  group, `GroupToJoin` sending it back to the wait; a group without one fails.

### models/new-device.ts
- What the members make of a device that committed itself in (`identity-provider/specs/e2ee.md
  § 3.4`, § 6.14). `refusesExternalCommit` — its removals reach only its joiner's account.
  `newcomerProven(newcomer, tree, approves, replaced)` — proven by what the conversation holds: a words
  approval under the key another leaf of its account carries in its own verifying words
  approval, at the newest generation those leaves carry; or a code approval by another device
  of its account with a leaf there, under that leaf's `drk_pub` (never one the newcomer
  carries); or a leaf of the same device over the same root key, there still or put out by its
  own commit (`replaced`): it is back, not new. The signatures go through `ApprovalCheck` (`@pinai/crypto`'s `credentialApproved`):
  credentials decode leniently, so the rule checks every one itself.
- `NewDeviceSeen` (`IE2eePort.onNewDevice`) → `NewDeviceLine`: this device's own timeline entry,
  one per commit (`newDeviceLine`'s id: the epoch and the device), dated by the commit,
  `withNewDeviceLine` (the same list when held). `readNewDeviceLines` — what the cache holds read
  leniently, an entry of another shape passed over. `memberName` — the name the conversation
  list gives. `describeNewDevice` — "⚠ Alice is now writing from a new device." and its
  explanation; singular "they": the instance knows nobody's pronouns.

### models/own-messages.ts
- `isHeldHere` — a message from the user's own account is this device's
  echo only when it holds a copy of it (optimistic id, server id, or an
  applied reaction). Any other came from one of the user's other devices:
  `receiveMessageUseCase` and the history load decrypt it like anyone's,
  and show nothing for one that doesn't decrypt (MLS never decrypts a
  device's own).
- `isOwnMessage` — the user's own message by its author's address, never the display name another
  person may share: whose messages `mayEdit` lets the user edit.
- `mayEdit(message, myAddress)` — the user's own message with a text that `mayReactTo` takes: never a send under
  way or one that didn't arrive (its id may be the client's), never an undecrypted placeholder. Both clients offer Edit
  by it.

### models/received-message.ts
- `receivedMessage(wire, app, source)` — the one builder for history rows
  (`historyWire`) and `new_dm` pushes (`pushWire`), once the ciphertext was
  tried: a timeline row (`ReceivedText`, the web `Message` without its looks), a
  reaction to fold, or nothing. What doesn't decrypt is nothing from history (it
  predates the device in the group: the archive brings it back) or from the
  account itself (`mine`: MLS never decrypts a device's own); live, a placeholder
  marked `undecrypted`, which history tries again.
- `edit` — the IdP replaces an edited message's ciphertext with the edit's, so history's row of
  one this device never held reads as the edit: its text, marked edited and `editOnly` (no
  attachment keys, no reply preview), `editedAt` the row's. Live, edits come as `message_edited`.
- `editOf(app, id)` — an edit's text, only for that message. `editedSince(held, editedAt)` —
  whether a held copy may miss the edit its history row carries: edited after the last edit read
  here (`editedAt`, kept by history and `receiveEditUseCase`). An edited copy of unknown time
  (restored; edited on this device, whose own ciphertext never decrypts) counts as current, or its
  row would fail to decrypt at each opening.
- The account's own history rows take the user's name, a push the IdP's; only a
  history row carries `edited`. Decrypting, the cache checks before it and
  archiving stay with the caller (`receiveMessageUseCase` live, `loadConversationUseCase`
  from history).

### models/reaction.ts
- `foldReaction(messages, appliedReactionIds, application, reactedByMe)` — once
  per reaction id, the id recorded even when neither the conversation nor the
  message is held: history decrypting a reaction the socket folded would count
  it twice, or — its keys gone — show it as an undecryptable row. The receive,
  load and restore use cases fold through `IConversationCache.update`.
- `mayReactTo(message)` — a message held under the IdP's id and read here: never `sending`, `failed`,
  `undelivered` or `undecrypted`. The phone offers its reactions by it.

### models/emoji-picker.ts
- What both pickers offer of emojibase's compact data, typed by the shape they read (`EmojiRecord`: the domain can't
  import emojibase): `pickerEmojis` drops the regional indicators, the components (group 2) and the skin tones (only
  the base emoji is kept); `EMOJI_CATEGORIES`; `matchesEmojiSearch` (the web's filter, a substring of label and tags),
  `searchEmojis` (trimmed, empty finds none), `emojisByCategory`.

### ports/conversation-cache.port.ts + usecases/dm/receive-message.usecase.ts
- `IConversationCache<M>` — one conversation's timeline (`ConversationTimeline`: messages,
  applied reaction ids, group events, new-device lines), read, and changed by a pure function
  over what is held as it runs: a field given back as it was is not written — the web's store
  sets only what was replaced (its cache guard skips the rest), the phone writes only the row
  that changed. Asynchronous: the phone's rows are sealed. Generic over each client's message
  shape (`CachedTimelineMessage`, what the domain reads); `toCached` gives a message that shape
  (the web's looks). `conversationIds` — for a push naming no conversation. The web's is
  `presentation/_libs/conversation-cache.ts`, over the store's `changeTimeline`.
- `receiveMessageUseCase` — a `new_dm`. One of the account's own held here (`isHeldHere`) is
  this device's echo, never decrypted: with its client id the optimistic copy becomes the sent
  one (`reconcileSent`), archived from its text (the send's answer may never come); without,
  a copy `sending` or `failed` is sent (`settleByEcho`). Any other is decrypted once (every
  failure a message that didn't decrypt), built by `receivedMessage`, folded or added, and
  archived. It answers `DmArrival` — `message` (`mine`: from another of the user's devices),
  `reaction`, `echo`, `nothing` — and the platform decides the ping, the unread count and
  the read marker.
- `receiveEditUseCase` — `message_edited` names no conversation: each held one is tried until
  one decrypts an edit of that message, archived under the edited message's author. The first
  conversation holding the message takes the text, marked edited, with the edit's time. One that doesn't
  decrypt changes nothing: this device's own edit, or one read already and pushed again — the held text
  is the best it has.
- `receiveDeliveryFailureUseCase` — `applyFederationStatus` wherever the message is held.

- **Decrypted once, whichever path**: a message held whole (not `undecrypted`, not `editOnly`) or a reaction applied is
  never decrypted again — its keys went with the first decrypt. `inConversationTurn` (`conversation-turn.usecase.ts`)
  runs the receive, the history load's decrypts, an edit's tries and a reaction's send one at a time per conversation over the same
  cache (a `WeakMap` keyed by it), so the socket and a phone's push bringing one message at once decrypt it once.
  `LiveMessage` (`models/received-message.ts`) — what a `new_dm` and a pushed message say outside the ciphertext;
  `liveMessageOf(row)` takes a history row through the same receive.

### models/pushed-message.ts + models/message-notice.ts + usecases/dm/receive-pushed-message.usecase.ts
- A message pushed to a phone (`identity-provider/specs/push.md § 6`): `PUSH_MESSAGE_INFO`, `pushMessageAad`, and
  `parsePushedMessage` — the opened JSON read strictly (UUID ids, the `new_dm` fields), anything else `null`.
  `IE2eePort.openPushedMessage` opens the seal (`@pinai/crypto`), `null` without an HPKE key.
- `receivePushedMessageUseCase` — opened; a `message-ref` read through `IDmPort.readMessage` (one row, the read marker
  left) with a session only; then `receiveMessageUseCase`. What the notice says comes from what is held: `show: false`
  for a seal that didn't open, a reaction, the account's own; else the sender, the group's name (the push's, else
  `groupNameOf`) and `noticePreview` (`null` when not decrypted).
- `replyQuote` (`models/reply-quote.ts`) — what a reply quotes of its message: `noticePreview`'s words, so a photo sent
  alone is quoted "📷 Photo", never an empty quote.
- `messageNotice` — "Bob" or "Bob · Hikers", the text, "📷 Photo" / "📷 3 photos" / "📎 plan.pdf" / "📎 2 files", "New
  message" for one not decrypted. `showsMessageNotice` — never in front, nor for a conversation muted on its own or by
  "mute all" (`notificationsAt`).

### usecases/dm/load-conversation.usecase.ts
- `loadConversationUseCase` — opening a conversation: its first history page (`openConversationUseCase`,
  which reads the list again), each row decrypted at most once — a held copy reused (forward secrecy
  deleted its keys), a placeholder tried again, an applied reaction skipped — and archived. Then one
  `update`: the texts merged, the edits made while away (below), `federation_status: failed` over
  the held copy (it wins the merge),
  the reactions folded once their messages are in, a reaction's live placeholder dropped, the group's
  changes merged. One change, so the phone writes its row once.
- A held copy is reused as it is, unless its row was edited since (`editedSince`): the row is
  then tried, and only an edit of that message changes the copy — its text, `edited`, its time —,
  archived under the copy's author; a later edit come live meanwhile stays. A row that doesn't
  decrypt (read already, its keys gone) changes nothing.
- It answers the rows it neither held nor could read (`UnreadRow`), which show as nothing.

### usecases/dm/fill-from-archive.usecase.ts
- `fillFromArchiveUseCase` — after each load, not waited for: the messages written before this device
  was in, from the archive, where another of the user's devices put them. Wanted: the placeholders held
  and the load's `UnreadRow`s. The archive is read newest first down to the oldest one's date, less
  `ARCHIVE_CLOCK_SLACK_MS` (`IE2eePort.archivedSince`, `null` without the words), never stopped as soon as
  they are found: an edit may come after in the read, and a held copy is never replaced.
- Only what was wanted goes in (`withRestored`), with its reactions — one read here while its message
  wasn't held counts then. A placeholder that was a reaction goes onto its message; a reaction only
  history holds stays out, its undoing perhaps unseen.
- One not found is looked for again after `archiveLookDelay` (30 s, doubling, an hour at most), kept
  per device core; a look that failed doesn't count.

### usecases/dm/send-message.usecase.ts
- `MessageSends` — a running app's sends, one instance: it keeps what must outlive a screen, the sends still under way (`settleStale` never fails one waiting for its
  conversation's join) and each unsent message's intent (a retry without one rebuilds it from the
  message, `canResend`).
- `send` — the copy shown at once, `sending`; then `enterConversationUseCase` (a Welcome or a join
  waited for, a DM's group founded), the text encrypted, `POST /api/dm` with the copy's id as
  `clientId` or the group's endpoint, the IdP's copy in its place (`reconcileSent`) and archived. Any
  failure is `failed`, named by stage (`report`). Every check runs before encrypting: it advances the
  sender's MLS counter, so a ciphertext never sent leaves the members behind.
- `retry` — `failed` in place; `undelivered` marked `resent` and sent again as a new message
  (`resent` answered, for the platform to scroll to it).

### models/attachment-draft.ts + usecases/dm/attachment-uploads.usecase.ts
- The attachments of the message being written, every client's strip. `AttachmentDraft` — in the order
  added, each under a local id with the platform's own file (`DraftFile`: a name and a size, the rest
  the screen's), `uploading` (0..1), `ready` (the IdP's row and its `AttachmentBlobKey`) or `failed` (a
  reason). `addToDraft` — up to `MAX_ATTACHMENTS_PER_MESSAGE` (5, the IdP's default), the rest refused
  for the screen to say, as is a file whose sealed bytes pass `MAX_ATTACHMENT_BYTE_SIZE` (50 MiB, the
  IdP's default; the AES-GCM tag counted) — before it is read; `canSend` — text or one ready, none uploading nor failed (a failed file is
  retried or removed, never dropped from the message unseen); `draftToSend` — the ready ones'
  ids and keys, aligned; `refusalLines` — what both clients say of an add's refusals ("<name> is larger than
  50 MB.", then the room once). `formatBytes` (`models/file.ts`) — a size as the screens show it.
- `AttachmentUploads` — one screen's draft: each file added is read (`read`, the platform's) and goes
  through `uploadEncryptedAttachmentUseCase` on its own, the session read as it starts; `cancel` aborts
  one under way silently or takes a finished one off, `retry`, `clear` after a send; `subscribe` /
  `snapshot`. The transport is the platform's (`Pick<IDmPort, "uploadAttachment">`).

### usecases/dm/react.usecase.ts
- `reactUseCase` — the user's reaction with an emoji, added or taken back by the held message's own `reacted`:
  folded at once under a local id (`newId`), encrypted, sent by its route (`ReactionRoute`: a group's to the group,
  never a member's 1:1), the IdP's row id recorded in `appliedReactionIds` — so its echo is this device's own
  (`isHeldHere`), never decrypted — and archived under it. Encrypt to record run in the conversation's turn: an echo
  beating the send's answer waits for the id. A failure folds the inverse under a fresh id. Without a route
  or a session nothing is shown nor encrypted (`unsent`): a ciphertext not sent leaves the members' MLS counters behind.

### usecases/dm/edit-message.usecase.ts
- `editMessageUseCase` — the user's own message, as `mayEdit` takes it, edited: the trimmed text shown at once, marked
  edited (its time unknown, as `editedSince` reads it: the row's edit is this device's own, never decrypted), encrypted, sent in place of the old (`IDmPort.editMessage`; peers get `message_edited`) and archived
  (`bufferEditForArchive`). An emptied or unchanged text sends nothing (`unchanged`). A failure puts the message back
  as it was — text, edited mark, its time — unless a later edit landed meanwhile, and answers `failed`, for a screen to
  offer the typed text again; without a session nothing changes, `failed` as well.

### usecases/dm/messaging-runtime.usecase.ts
- `MessagingRuntime` — what a running app schedules for its conversations, every client's, shaped
  as `AnsweringRuntime`: `start` (the device is in) starts the archive's uploads, reads the
  Welcomes waiting and joins the conversations not held; `socketEvent` catches a group up on
  `mls_commit` and reads the Welcomes on `mls_welcome_ready` (`conversationsStale` when one
  brought a group: its row comes with the same Note); `conversationsChanged` joins only when the
  ids or removals changed — a row changes at every message —; `reconnected` joins again. The app's
  `ConversationJoins` is handed in: a send waits on the joins it starts.
- `DeviceFanout` and `KeyPackageTick` are their own classes, started beside it: each platform runs
  them where it holds their inputs (the web: the fanout's hook, the tick with the gate in the
  layout). The archive's restore isn't scheduled here: it follows the key share
  (`HistoryRestore`), before the app too.

### models/history-key.ts + the history key's use cases
- The account's passphrase in generations (`identity-provider/specs/e2ee.md § 3.6–3.9`).
  `HistoryKey` — generation, salt, check value, approval public key; `CurrentHistoryKey` adds
  `setByDevice`. `passphraseVerdict` — words hold a key only when both values are its own.
- `standingAgainst(key, kept, newestSeen, rootKey)` — `holds` (`settled` when approved over the
  device's root key as it is now, `isSettled`), `mismatch` (`check-value`, `approval-key`,
  `rollback` — a generation below the newest seen, or none after one —, `relabelled` — the kept
  generation's key under another number; the words are kept, nothing uploaded), `no-key`,
  `no-passphrase` (with the key's generation). Generations only move forward; words give the one
  generation they were kept for. `newestGenerationSeen`, `approvalCarriedOver`; `buffersForArchive`
  — `unchecked`, `holds`, and `no-passphrase`: a device let in by a code reads before its words come;
  `carriesWordsApproval` — the leaves carry the words' approval while the standing holds the
  generation the words were kept for: words a later generation replaced approve nothing any more.
  `savesToArchive` — entries go only once `holds` is `settled`: the device approved itself with its
  words and reported. The instance takes uploads from any device approved under the key, by its
  words or by a device so approved, and refuses the rest (`approval_required`); waiting for its own
  approval is stricter, and every holder makes it. `opensSaves(before, after)` — saves held back
  may go: the device came to stand so under a generation it didn't just before.
  `PendingHistoryKey` — a pending key with when it was written (`mintedAt`). `settlePending(pending,
  current, now)` — `keep` (it is the key in force), `send-again` (generation 1, none in force: the
  first device's), `leave` (a row written in the last `PENDING_KEY_FRESH_MS`, 2 minutes: its `PUT`,
  this tab's or another's, may still land), `erase` (anything else — a later generation's `PUT` is
  never sent by itself). `startOverGeneration(current, newestSeen)` — the one after the key in
  force, `null` unless past every generation seen (a number another device may hold is never
  reused; none after generation 1 was seen is refused too). `firstWordsShownOffline` — the setup
  page shows kept words with the IdP out of reach only for generation 1, nothing pending.
- `IHistoryArchivePort` — `getKey` (`null` before the first), `setKey` (compare-and-set:
  `history_key_conflict` for another device's), uploads naming their generation
  (`stale_history_key`), `wipeArchive` (entries only). `IDeviceDirectoryPort` —
  `approveByPassphrase`, `reportHistoryKey`.
- `set-up-this-device.usecase.ts` registers the device then names its session: setting a key,
  approving and reporting take the naming. It publishes no KeyPackage: that waits until the
  device is in (`registerIdentityUseCase`).
- `settle-pending-history-key.usecase.ts` — a pending key (minted, sealed, its `PUT` unanswered)
  settles before anything else, by `settlePending`; one kept past generation 1 is a start over whose
  answer was lost, its words kept to show. `pendingKeyTurn(deps, run)` — what writes, sends or
  settles the pending key runs in it: the settle, the start over's read-mint-`PUT`-promote (and its
  re-read after a refusal), the first device's mint and `PUT`. One at a time per engine (so per
  page), then across the account's tabs under `deps.pendingKeyLock` (`PendingKeyLock`, the web's
  `navigator.locks` keyed `pinai-pending-key:<actor>`); without one, the page's turn and the fresh
  rows' two minutes are what keep a settle off a `PUT` on its way.
- `bootstrap-first-device.usecase.ts` — the first device: no key in force, generation 1 is minted
  and sealed as pending, set, then kept, approved, reported, its KeyPackages published, and shown;
  another device's key erases it (`has-key`, nothing published). A device without words on an
  account with a key mints nothing.
- `restore-history-from-passphrase.usecase.ts` — typed words checked against the key in force, an
  empty archive or not, a key below the newest seen refused (`rolled-back`); right, the restore
  marked due, the words kept, approved and reported, its KeyPackages published, then shared
  (`shareOnceHeld`) — `kept`; `key-changed` when a generation lands meanwhile. The restore is
  `HistoryRestore`'s, so one cut short runs again.
- `approve-by-passphrase.usecase.ts` — a device that comes to hold the current passphrase
  approves itself and reports; `stale_history_key` reads the key again and answers the standing.
  `approveHeldWords` — the one rule for a standing holding the key without that approval (a flow's
  is best effort): approved, then shared; `tryApproveHeldWords`, never thrown (`device_required` and
  an instance out of reach left for the next try, anything else reported) — what
  `checkAdmissionUseCase` runs at every check, so the gate's checks and the KeyPackage tick approve
  again within the page load; `approveHeldWordsUseCase` — the same over the standing held, for the
  socket coming back.
  `shareOnceHeld` (`share-history-key.usecase.ts`) — what a flow runs once the device holds a
  generation, after its KeyPackages: typed words, an accepted share, the startup check settling
  (`check-history-key`); failures to an injected `report`. `dueRestore` (`models/history-key.ts`)
  — a restore due under a generation runs while it is held, is moot once a later one is in force.
- `start-over.usecase.ts` — § 6.11. New words a start over set and nobody went past
  (`IE2eePort.newWordsToShow`), still the generation in force, are answered again — never a second
  start over. Else `signedInRecently` first (`recent-sign-in`, nothing minted); set up; in
  `pendingKeyTurn`, generation n+1 (`startOverGeneration`, else `rolled-back`) minted as pending and
  `PUT`. A `409 history_key_conflict` or `401 insufficient_user_authentication` reads the key again:
  in force after all, kept; else the pending key erased (`conflict` / `recent-sign-in`). Any other
  failure keeps it (trying again sends the same words, or finds them in force). Once the IdP took
  it, the start over has happened: the words kept and marked to show (`promotePendingHistoryKey({
  show })`, until `dismissNewWords`), then approving, reporting, the KeyPackages and `shareOnceHeld`
  best effort — reported, never thrown; the page-load check, the tick and the fanout redo them —, and
  `started-over` with the words. `key-changed` when another generation lands before the approval
  (the words no longer to show).
- **Start over requests** (`identity-provider/specs/e2ee.md § 3.12`; `models/start-over.ts`,
  `ports/start-over.port.ts`, `start-over-request.usecase.ts`). A device not approved under the key
  in force sets the next generation only through its own request, matured once no approved device
  has been used for 7 days. `StartOverRequest` (times as epoch ms, the IdP's clock), `StartOverRead`
  (`none`, a `request`, `elsewhere`: another device's it may not read, `403 approval_required`).
  `startOverReady` — past `readyAt`, or ready as it opened (`readyAt ≤ createdAt`: none to wait for,
  whatever this device's clock says). `askingState` — `choice`, `waiting`, `ready`, `elsewhere`, and
  how its latest one ended: `cancelled` (said), `approved` / `superseded` (the gate's), anything
  else the choice. `START_OVER_REREAD_MS` (5 min): the date moves only when an approved device is
  used, and nothing is pushed then. `requestToPrompt` — another device's open request, whenever the
  IdP answers one: it does only to the devices approved under its generation, those it lets cancel;
  `promptShown` — "Not now" for the page load. Refusals by code, pure: `askRefusal` (`not-needed` —
  `ALREADY_APPROVED`, `NO_HISTORY_KEY`: the device sets it itself —, `elsewhere` —
  `START_OVER_PENDING` —, `too-many` — `429`), `finishRefusal` (`not-ready` with its date,
  `request-required`), `readsElsewhere` (`approval_required`), `endedAlready` (`410` / `404`).
  `FinishHold` — a finish refused as too early held back (`holdAfterRefusal`, `heldBack`) until this
  device's clock passes the IdP's date by its lead (`clockLeadOf`; unknown, one reread), or a reread
  moves the date. `askToStartOverUseCase` — set up, then `POST`. `readStartOverUseCase`,
  `startOverToPromptUseCase` (`{ request, answersCodes }`: `mayAnswer` over the standing, which
  only decides whether "It's me" is offered), `endStartOverUseCase`. `startOverUseCase` is the
  finishing: a `finishRefusal` erases the pending key like a conflict's.
  The panel's rules, every client's: `startOverStage` (the choice until it may ask or when the read
  failed, a loader until read, waiting while held back), `readyAtOnce`, `endedNote`,
  `sightStartOver` (seen open here, then approved or superseded: told once per request; only read
  ended after a reload, nothing), `matureRereadDelay` (a second after it matures, within a timer's
  range). `StartOverFlow` (`start-over-flow.usecase.ts`) — ask, finish, withdraw, one at a time,
  over the functions and hooks it's given (`known`, `held`, `reread`, `step`): asked and matured, or
  not needed, it finishes at once; a too-early finish is held (`holdAfterRefusal`) and the request
  read again; a failed finish shows new words it may have set (`newWordsToShow`). It answers a
  `StartOverFlowResult` the platform words: `started-over`, `needs-recent-sign-in`, `went-otherwise`,
  `rolled-back`, `too-many`, `failed` (during ask, finish or withdraw), `quiet`.
- `take-device-baseline.usecase.ts` — `takeDeviceBaseline`, best effort: bootstrap after
  generation 1 is set, typed words and an accepted share once kept, `finishNewGeneration`
  (with its intent), the settle of a lost answer's pending key (the intent minted with it).
- `devices-from-before.usecase.ts` — the new words' screen: the list read and reviewed,
  `fromBeforeDevices` over it, with the cause.
- `start-over.usecase.ts` exports its pieces for the replacement: `unseenNewWords`, `setNewGeneration`
  (`rearchive` mints the words for a re-archive and promotes them so; `over`, the generation they
  replace — another in force by then, read in the pending key's turn, is a `conflict`, the pending key
  erased; `intent`, minted with the pending key), `finishNewGeneration` — both given the
  `BaselineIntent`; `StartOverInput.refused`, "It wasn't me"'s device.
- `replace-words.usecase.ts` — "Replace my words" (Settings → Devices), `WordsReplacement`:
  - new words not gone past answered again;
  - a pending key a replacement minted, in force (its answer was lost): kept and shown, no password,
    nothing brought; any other pending key, or a standing not `holds` (checked fresh): `not-acting`;
  - `restore-due` (a restore under the generation held not applied yet), `cache-unread`
    (`cacheRead`), then `recent-sign-in`, all before anything is minted;
  - the archive brought onto this device first (`restoreHistory`, `restoredMessages`, the injected
    `applyRestored` — the restore's own apply): failing, `restore-failed`, nothing minted;
  - then the start over's flow with `{ rearchive: true, over }`: the archive erased by the `PUT`, the
    words kept, shown, approved, reported, shared — `replaced`. A conflict or `401` erases the pending
    key, its mark with it; a re-archive still due from before stays.
- `check-history-key.usecase.ts` — the pending key settled, then the standing; holding the key
  unsettled, the approval made (`approveHeldWords`, thrown: the page load tries it at the next route). `start-this-device.usecase.ts` — what a page load runs: the naming,
  the HPKE key sent again when the instance lacks it (below), then that check.
- `restore-own-hpke-key.usecase.ts` — the device's own row read at each start: listed without its HPKE
  key, or with another (`lacksOwnHpkeKey`, `models/device.ts`), it registers again (`again`, the same
  keys). An instance from before 0.4.0 took a registration and dropped the key, saying nothing: updated
  since, no code approved from that device (`keys-refused`, `hpke-key`) and no share reached it, until its
  attestation's end a year on. Clients update before the instances they talk to: **a new field an older
  instance ignores must be checked there, never assumed kept**. Nothing is sent to one that still doesn't
  list the field (`hpke_public_key` absent, not `null`): a registration makes a new attestation, which the
  leaves take in every group.
- `clear-history-backup.usecase.ts` — the entries erased; the words and generation stay.

### models/key-share.ts + ports/key-share.port.ts + the key shares' use cases
- The passphrase from a holder to a handshake partner (`identity-provider/specs/e2ee.md § 3.11`);
  the bytes, seal and signatures are `@pinai/crypto`'s (`IE2eePort.sealHistoryShares`,
  `openHistoryShare`). `IKeySharePort` — `POST` / `GET /api/history/key-shares`, `null` on `404`.
- `shareCandidates` — partners listed once, unrevoked (nor seen revoked), not holding the
  generation, not forgone, carrying a `by: device` approval by this device **and** listing one by
  it on this device's row: a partner whose handshake ended before it approved back gets nothing.
  One listed under another root key than the exchange gave is refused (`root-key`) before its
  approvals are read: the list only shows approvals binding the root key it lists. `@pinai/crypto`
  verifies both approvals. `shareText` / `shareWords` — 24 lowercase words, single spaces.
- `shareRefusal` — by code: `final` (`history_key_held`, `not_the_approver`, `access_denied`,
  `not_found`, `invalid_request`), `stale` (`stale_history_key`), `later` (the rest, no answer
  included).
- `share-history-key.usecase.ts` — each share posted once a call: `final` → `forgoHistoryShare`
  (never sealed again that page load), `stale` → the key read again and nothing more sent, `later`
  → the next refresh. Called by the answerer, the sync's review and `shareOnceHeld`.
- `accept-history-share.usecase.ts` — a device not holding: its share, then the key in force (a
  share of another generation, or a key below the newest seen, is `stale`), the four checks, the
  restore marked due, the words kept (18f's `keepPassphrase`), approved, reported (the share
  deleted), KeyPackages published, then shared on. `AwaitedShare` — the restore page's wait, over
  an injected `accept` (the page's one guarded call), on `enterDelay`, `again` starting the backoff
  over; ends `kept`, `unusable` (a share failing a check: the same one would again) or `ended`
  (`endsTheWait`).
- `restore-due-history.usecase.ts` — `HistoryRestore`: one run at a time, only over a cache read
  back (`cacheReady`), the messages to an injected `apply`. Applied, the mark stays, stamped: the
  cache's write may not have landed. A later page load runs it again — idempotent, silent — and
  only then clears it. A failure stays due for the next start; a later generation makes it moot.
- `SHARE_WAIT_AFTER_IN_MS` / `RESTORE_WAIT_MS` (`models/approval-handshake.ts`) — let in by its
  partner with no share after a minute, the asking page goes on; the words kept, it waits 15 s at
  most for the restore, which carries on behind the app. `endsTheWait` — what ends an approved
  device's waits: `device_mismatch`, or a revoked device (`403 access_denied`).

### models/history-archive.ts
- `ArchiveEnvelope` — an archive entry before it is sealed: a message or an
  edit, its sender, its instant, and a message's attachments as the IdP
  lists them (`MessageItem` renders from that list; the keys alone show
  nothing). `archivedText` / `archivedEdit` build it; nothing else should.
- A message is archived wherever this device first holds its text: the
  send's answer (and its echo, for an answer that never came), a live
  decrypt, a decrypt on opening the conversation. An edit is its own entry
  under the id its MLS ciphertext gives (`editEntryId`: the SHA-256 digest
  as a version-8 UUID), the same wherever it is met, the edited message's
  sender as its sender. A reaction is
  its own entry under its message id (`reactUseCase` archives it under the IdP's row),
  removals included, or a removed reaction would come back.
- `encodeArchiveEnvelope` / `decodeArchiveEnvelope` — JSON, with byte
  fields (attachment keys) written `{ $bytes: [...] }`: plain JSON turns a
  `Uint8Array` into an object no cipher takes back.
- `restoredMessages(entries)` — the archive as messages, oldest first: each
  text once, the latest of its sender's edits applied, in its conversation,
  with the reactions still on it — each reactor's last add or remove per
  emoji, so one archived twice counts once.
- `reactionsToReplay(cached, restored)` — the restore folds reactions, recording
  each id: the history load may decrypt one again (sent after the device joined).
  Only for the messages the cache doesn't hold whole (`undecrypted`, `editOnly`) —
  a held copy wins, reactions included.
- `apply-restored-history.usecase.ts` — the restore's apply, every client's: one
  `IConversationCache.update` per conversation, a turn between them (`withRestored`:
  seeded, the reactions replayed, a snapshot's counts set, the reactions since applied
  on top, those it counted recorded only); `restoredText`, a restored message as a
  timeline keeps it. It answers the conversations it changed.
- `ARCHIVE_UPLOAD_LIMIT` — the IdP takes 50 entries per upload;
  `ARCHIVE_BUFFER_LIMIT` — at most 1000 wait on a device, the oldest dropped.
- `edited` on an envelope — a text archived as last edited, no edit entry beside it (a
  re-archive's); `archivedText(…, edited)`, `restoredMessages` keeps the mark.
- A reaction snapshot (`reaction-snapshot`, `archivedReactionSnapshot`): a re-archive's count of one
  message's reactions, `{ target_message_id, as_of, reactions: [{ emoji, count, reacted }] }`,
  `reacted` the user's own; `as_of`, the sealing device's clock, is for information only.
  `restoredMessages` dates a snapshot by its archive row's `created_at` (`ArchivedEntry.archivedAt`,
  the IdP's clock, as the named reactions' dates are; the latest row wins) and gives its message a
  `reactionSnapshot`: the counts as the base, the named reactions dated after the row (`since`,
  oldest first) applied on top, those at or before it `counted` (their ids recorded only). A snapshot
  without a row date is left out. `snapshotsToReplay` — on the held-copy rule. A reaction made before
  the row but not counted in the snapshot (it reached the cache late, or after the run read it) is missed.

### models/history-rearchive.ts + usecases/e2ee/rearchive-history.usecase.ts
- The archive re-made from this device's cache after a replacement of the words, one conversation
  at a time, never the whole plan. `rearchiveConversations` — by id; `conversationEntries(id,
  messages, me, asOf)` — `CachedMessage` (the web `Message`'s shape), messages by instant then id,
  each a text entry (its latest text, `edited`, attachments' keys, reply) then, with reactions, one
  snapshot under `{ reactionsOf }`: its id keyed by the history key, the engine's. Left out:
  `undecrypted`, `UNDECRYPTABLE_TEXT` (`models/dm.ts`), `failed` / `sending`, no `authorAddress`, a
  message id met twice in a conversation.
- `RearchivePosition` / the cursor — the last entry the IdP took (part 0 the text, 1 the snapshot);
  `remainingAfter`, `rearchiveProgress` (messages, counted without building an entry),
  `rearchiveBatches` (one conversation, 50 at most: a `403` refuses a batch whole). `dueRearchive` —
  the restore's rule, the device approved under the generation too (`savesToArchive`), else
  `unapproved`.
  `rearchiveRefusal` — `retry` (no answer, `5xx`, `429`, `408`; `REARCHIVE_RETRY_DELAYS_MS`),
  `stale`, `wait` (`approval_required`), `skip` (another `4xx`), `stop` (a `401`, the rest).
  `REARCHIVE_PACE_MS` between batches. `parseRearchiveDue` — the row.
- `HistoryRearchive` — one run at a time, under the injected `lock` across tabs (the cursor never
  goes back); a call made while one runs marks it to look once more as it ends, so a resume signal
  mid-run isn't lost. Once per page load and generation: marked tried only once the cache was read back,
  and a run that ran out of tries on no answer left untried for a later call (a reconnect). Each
  batch sealed once (`sealForRearchive`) and sent until taken (`uploadRearchive`; the IdP keeps the
  first upload of an id), the cursor kept after each; a skipped batch counted; `stale` or a key not
  held reads the key again — still held, the batch once more; a later generation `abandoned`, the
  row dropped; signed out, `signed-out`, untried; `approval_required`, or a key read after `stale`
  finding the device holding the generation unapproved, `paused` at its cursor, untried — a later
  call goes on (the app's: `IE2eePort.onSavesResumable`); anything else `failed`, the row kept.
- `usecases/e2ee/catch-archive-up.usecase.ts` — `catchArchiveUpUseCase`: once a generation
  (`archiveCaughtUp`), on a device approved under it, the cached messages dated while it was without
  the words (`timeWithoutWords`: from its sign-in, or the generation's first holder, to its own
  approval by them, five minutes' slack each side) saved through `conversationEntries` and
  `sealForRearchive`: a device from before `no-passphrase` buffered dropped them. Not the whole
  cache: it would bring back a backup the user cleared. No cursor: cut short, it throws, and a later
  call sends it all again, the IdP keeping the first upload of an id. The web and desktop run it; the
  phone doesn't.

### models/idp-error.ts
- `IdpError` — a refusal as the IdP sent it: status, `error` code, the
  `error_description` as the message, and the `actor_uri` it names (the
  group invitee who can't be added). `@pinai/api` builds it (`idpErrorFrom`)
  so the UI matches on the code, never on the words.
- `needsRecentSignIn(error)` — the IdP asking the password again before a
  sensitive action (`RECENT_SIGN_IN_REQUIRED`, RFC 9470's
  `insufficient_user_authentication`): the user signs in again, then retries.
- `isDeviceMismatch(error)` — the session names another device
  (`DEVICE_MISMATCH`): `sign-in-again.usecase.ts`.
- `isStaleHistoryKey` / `isHistoryKeyConflict` — a generation that isn't the current one; another
  device's generation set first.
- `isDeviceProofInvalid` — a naming proof refused; `isDeviceRequired` — the session named no
  device yet; `isApprovalRequired` — only an approved device
  does that (revoke an approved device, turn the second factor on, read or end another device's
  start over request, clear the history backup or sign the other devices out once there is a
  key, or save to the backup); `START_OVER_REQUIRED` / `START_OVER_NOT_READY`, the latter's date in `IdpError.readyAt`
  (`@pinai/api` reads the body's `ready_at`).
- `isUnreachable` — no answer (a failed fetch is a `TypeError`, a `TimeoutError`) or a `5xx`;
  a refusal or a nonsensical answer is not. Only it falls back to what was recorded.

### usecases/e2ee/replenish-keypackages.usecase.ts
- The KeyPackage tick (entry, every 6 h, `key_packages_low`): the attestation
  renewed when due (`identity-provider/specs/e2ee.md § 6.7`), then — only while the
  device is in (`checkAdmissionUseCase`) — `replenishKeyPackages`, which fills to the
  cap only a stash at the threshold or not listed (§ 3.5), a first batch included; a
  device out gets `status: null` and refills nothing. A failed renewal holds no refill
  up; it is answered as `renewalFailure` (the platform signs in again on
  `device_mismatch`) and tried again at the next tick. A registration bringing a new
  attestation is announced (`IE2eePort.onDeviceRegistered`).
- `KeyPackageTick` — when it runs, every client's: at `start` (the device is in), every
  `KEY_PACKAGE_REFILL_INTERVAL_MS` and on `key_packages_low` (`low`), the token read at each run.
  Without it a device's siblings can't add it once its first stash is used.

### usecases/e2ee/distribute-group-keys.usecase.ts
- Keys new group members one at a time: concurrent Add commits race the epoch.
- An invitee whose instance hands out no KeyPackage (`KeyPackageUnavailable`
  in `models/group.ts`, thrown by `@pinai/crypto` around the claim) is taken
  off the group again, so its roster stops naming someone who can never read
  it. A refused claim — they blocked the creator, or don't admit them — lands
  here. A failure past the claim keeps the member: the MLS state may hold them.

### models/group-event.ts
- `GroupEvent` — a change to a group (`created`, `added`, `removed`, `left`,
  `renamed`, `role_changed`) as the IdP pushes it in `group_event` and lists it
  in the history; `ConversationHistory` (`models/dm.ts`) carries a page's.
- `describeGroupEvent(event, me)` — the line the conversation shows, worded
  for the reader: "Alice removed you", "You added Dave", "Alice stepped down
  as admin". The handle stands in for a name only when the IdP has none.
- `groupEventActor(event, me)` — who made it, "You" or their name: the rename
  card (`GroupRenameNotice`) sets it apart from the line.

### Renaming a group (`models/group.ts`)
- `mayRenameGroup(conversation)` — any member of a group, as the IdP lets
  them (`PATCH /api/groups/:id`); never one removed from it, never a DM.
- `groupRename(draft, current)` — the name to send (`readableName`), or
  `null` when nothing readable, over `MAX_GROUP_NAME_LENGTH` (50 code points,
  the IdP's limit at creation too), or the name it has. An unnamed group
  (`current` null) takes any name.
- `newGroupName(draft)` — a new group's name (`readableName`), `{ name: null }`
  when nothing readable is typed (the group then titled by its members), `null`
  — nothing to send — past `MAX_GROUP_NAME_LENGTH`.

### Leaving a group (`models/group.ts`)
- `mayLeaveGroup(members, actorUri)` — the IdP's rule (`409` on
  `DELETE /api/groups/:id/members/:me`): the last admin stays while anyone
  else is left; another admin, or nobody else, lets them go. Checked before
  the request so the refusal is said in plain words.

### A group the user was removed from
- `DmConversationSummary.removed_at` — the group stays listed as it stood,
  with its history up to the removal; nothing can be sent to it.
- `dismiss-group.usecase.ts` — `DELETE /api/groups/:id` first, then
  `IE2eePort.forgetGroup` drops its MLS state; a refusal keeps the keys.

### Leaving a group's MLS state with its roster
- `leavesToRemove(leaves, roster, me)` (`models/group.ts`) — every device of
  someone the roster no longer holds, every leaf whose credential names
  nobody, every leaf a check shows forged (`leafOrigin`); nothing when the
  roster doesn't hold `me`, a view of the group that isn't the user's.
- `remove-group-member.usecase.ts` — the REST removal first (the IdP checks
  it), then `IE2eePort.pruneGroup` with the roster that remains. A prune that
  fails doesn't undo the removal (`cutOff: false`): the next look finishes it.
- `reconcile-group-keys.usecase.ts` — what a leave can't do for itself, and a
  removal cut short: an admin's client prunes on `member_removed` and when
  the group opens. Other members leave it to admins, so fewer clients race
  for an epoch. See `identity-provider/specs/e2ee.md § 6.8`.

### models/conversation-search.ts
- `searchConversations(sources, query)` — the DM sidebar's "Find or start a
  conversation": friends (`people`), conversations, servers and channels
  (`places`), each row on its best text (one matching at a word's start before
  one matching inside a word), rows matching at a word's start first. Only what
  the sidebar shows is searched: never message text, the last-message preview
  included.
- A friend is one row: their 1:1 is left out of `conversations` (every friend
  has one, minted when the request is accepted), so it only lists groups and
  1:1s with people who aren't friends. A group is found by a member's name too.
- `matchText` ignores case, diacritics and the ʻokina / apostrophes — names are
  written with and without them — and answers a range of the original text, so
  the mark falls on what is displayed. Letters decomposing leaves whole fold to
  base letters as Postgres's `unaccent` folds the Latin ones (æ → ae, þ → th,
  ø → o…), so a name's highlight falls where the IdP's people search matched.

### models/people-search.ts + `ISocialPort.searchPeople` / `lookupAddress`
- "Add a friend" (`identity-provider/specs/identity.md § 7`): by name on the instance and among the
  other instances' people of the user's groups (`PeopleFound`: `server`, `groups`), by exact address
  anywhere else. `Person` as the IdP answers it; `friendship_id` only with `request_received`.
- `searchMode(text)` — any `@` makes it an address: `address` once something comes before it and a
  complete domain after it — a host with a dot, or `localhost`, an optional port
  (`alice_x7k2p@localhost:8080`) —, else `address-incomplete`; one leading `@` is dropped
  (`@kai@moana.social`, as other fediverse apps write it), which the IdP accepts too. Without one,
  `intro` under 2 characters, counted as the IdP counts them (combining marks aside), else `names`.
- `search-people.usecase.ts` finds nobody, without asking, for a query the IdP refuses rather than
  answers (`findsNobody`: over 100 characters, a control character). `lookup-address.usecase.ts`
  sends only what `searchMode` calls a complete address; the adapter answers `found`, `not-found`
  — a `404`, or a `400`: the IdP couldn't read the address, which for one that looks complete
  means a space, a `/` or a control character before the `@` (`kai moana@moana.social`), where no
  account can be —, `unreachable` (`502`); anything else rejects.
- `nameMatch` — the highlight: `conversation-search.ts`'s folding (`matchFolded`), the query taken
  as the IdP takes it, trimmed, a leading `#` kept.
- `shownRelation(relation, action)` — a row of "Add a friend": the user's Add or Accept under way
  (`sending`, `accepting`), then answered (`request_sent`, `friend`) over the relation it was made
  on; an answer of the IdP's saying otherwise wins, so a search read again never undoes it.
- `changesRelation(type)` — the pushes after which an open search is read again (a request
  arriving must turn Add into Accept, or Add would send one the other way): `friend_request`,
  `friend_accepted`, `friend_removed`, `blocks_updated`. The user's own Add or Accept reads the
  names again only: a lookup asked again resolves the address on its instance once more.

### models/identity.ts
- `actorUriToAddress(uri)` — only sanctioned converter between
  `http(s)://<host>/users/<handle>` (canonical AP/backend form) and
  `<handle>@<host>` (UI form). Always import from here; never hand-parse `@`
  or `URL` elsewhere.
- `addressParts(address)` — `{ handle, host }`, split at the last `@`; the
  host tells a local person from a federated one.
- `personName(actorUri, displayName)` — the display name, the handle only
  when the person's instance has none.
- `instanceOrigin(uri)` — the instance a URL belongs to, as an origin: an
  actor's attests its devices, and names itself so in their credentials.

### models/avatar-tone.ts
- `avatarToneFor(seed)` — a person's tone from their address, the same on every client (`sec` is
  left to groups); each client paints `AvatarTone` in its own palette.

### models/presence.ts
- `UserStatus` — presence as the UI models it (`online | idle | dnd |
  invisible | offline`); domain vocabulary because `setPresenceUseCase`
  takes it
- `PresenceState` (`online | away | offline`), `PresenceSnapshotEntry`,
  `PresenceUpdatePayload`, `TypingEventPayload`
- `presenceToUserStatus()` maps presence → UI `UserStatus` (away → idle)

### ports/presence.port.ts
- `IPresencePort.getPresence(idpUrl, token, actorUris[])` —
  `GET /api/presence?actors[]=...` (URIs only; backend rejects nothing but
  takes only the canonical form)

### usecases/presence/
- `get-presence-snapshot.usecase.ts` — initial state on page load
- `send-heartbeat.usecase.ts` — pumps `{ type: "heartbeat" }` over WS every 30s
- `restate-presence.usecase.ts` — once a connection is (back) up, the status the user chose is
  told again (the IdP reads a new connection as online); nothing for online
- `send-typing-start.usecase.ts` — emits `{ type: "typing_start" }`,
  rate-limited to 1/s per conversation

### usecases/auth/ensureAuthenticated.usecase.ts
- Guards access to protected routes
- Already authenticated → returns immediately
- Token gone + `idpUrl` known → delegates to `startLoginUseCase` (silent re-auth via IdP session cookie)
- No `idpUrl` → throws so the caller can redirect to the landing page
