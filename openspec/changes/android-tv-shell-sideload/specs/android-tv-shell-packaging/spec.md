## ADDED Requirements

### Requirement: Thin Expo WebView shell is the packaging source of truth
The monorepo SHALL provide an Expo shell under `apps/android-tv/` using `react-native-tvos` and a WebView that loads the hosted `/tv` experience. It MUST NOT embed the Next.js bundle or use a cross-origin iframe for handoff. The Expo shell MUST replace any pre-pivot native Kotlin/Gradle scaffold under `apps/android-tv/`. The shell MUST attempt to keep the screen on while visible.

#### Scenario: Successful handoff when online
- **WHEN** the shell launches and the device has network connectivity
- **THEN** the WebView loads the baked `/tv` URL including a unique `launch` query value after showing splash

#### Scenario: Offline or stalled handoff surfaces retry UI
- **WHEN** the device is offline or the handoff does not commit within the configured timeout
- **THEN** the shell shows an error UI that allows retry and BACK to exit without completing handoff

### Requirement: Build config bakes URL and version without hardcoding the host
The build SHALL use `VKARA_TV_URL` when set. Otherwise, `app.config` SHALL read `vkara.defaultTvUrl` from `apps/android-tv/package.json` or one equivalent documented field. Committed application source MUST NOT hardcode a production host as the source of the baked URL. The Expo app version in `apps/android-tv` SHALL be the source for `android-v*` release tags.

#### Scenario: Default URL when env unset
- **WHEN** `VKARA_TV_URL` is unset during config evaluation for an official build
- **THEN** the app bakes `vkara.defaultTvUrl` and committed source still does not treat a production host literal as the bake SoT

#### Scenario: Custom URL bake
- **WHEN** `VKARA_TV_URL` is set to a valid `https://…/tv` URL during build/config
- **THEN** the built app hands off to that URL

#### Scenario: Invalid URL rejected
- **WHEN** `VKARA_TV_URL` does not start with `http://` or `https://`
- **THEN** config or build fails with a non-zero exit code

### Requirement: Stable applicationId and Leanback home-row identity via config-tv
The Android `applicationId` and Expo `android.package` SHALL remain `app.vkara.tv` across versions. The project MUST use `@react-native-tvos/config-tv` or an equivalent documented TV prebuild configuration. Generated native projects SHOULD use Continuous Native Generation and ignore `android/` in Git rather than rely on committed Gradle trees.

#### Scenario: Package id unchanged across shell versions
- **WHEN** a new shell version is built for release
- **THEN** the APK still declares application id `app.vkara.tv`

#### Scenario: Leanback launcher present after prebuild
- **WHEN** TV prebuild/EAS generates the Android project with config-tv enabled
- **THEN** the Android manifest includes a Leanback launcher entry and references a 320×180 banner

#### Scenario: Sideload without Google Play
- **WHEN** a user sideloads the APK without Google Play publication
- **THEN** it installs as a landscape Android TV home-row app

### Requirement: Cleartext policy split for official vs self-host rebuilds
Official release builds with cleartext disabled SHALL NOT load cleartext HTTP targets under the default network security policy. Builds produced with `VKARA_ALLOW_CLEARTEXT=1` SHALL allow cleartext HTTP so self-hosters can point at LAN `http://` URLs. Documentation SHALL describe the cleartext rebuild path; the default CI/EAS release path MUST leave cleartext disabled.

#### Scenario: Official release rejects cleartext
- **WHEN** an official release APK (cleartext off) is configured with an `http://` handoff URL
- **THEN** the WebView does not successfully load that cleartext target under the default network security policy

#### Scenario: Cleartext rebuild allows LAN HTTP
- **WHEN** an operator builds with `VKARA_ALLOW_CLEARTEXT=1` and a valid `http://` `VKARA_TV_URL`
- **THEN** the resulting APK is permitted to load that cleartext URL

### Requirement: Back behavior matches Tizen handoff semantics
Before handoff completes, BACK MUST exit the application. After a successful handoff, the WebView history MUST be cleared (or otherwise prevented from returning to splash). After handoff, BACK MUST navigate WebView history when available and MUST exit the application when WebView history is empty.

#### Scenario: BACK on splash exits
- **WHEN** the user presses BACK while splash or error UI is showing before handoff
- **THEN** the application exits

#### Scenario: BACK after handoff with empty history exits
- **WHEN** handoff has completed, history was cleared, and the user presses BACK with no WebView history
- **THEN** the application exits
