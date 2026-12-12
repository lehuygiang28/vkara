# tv-chrome76-runtime Specification

## Purpose
Hosted `/tv` web runtime compatibility floor for Tizen 6.0 (~Chrome 76): client downlevel, verify gate, polyfills, and non-sticky TV document cache headers.
## Requirements
### Requirement: Client bundles downlevel to Chrome 76
The web app build SHALL rewrite client assets under `.next/static` so JavaScript syntax is compatible with Chromium 76 (Tizen 6.0). The default target SHALL be `chrome76` (overridable via `TV_CHROME_TARGET`). Skipping the downlevel pass MUST be opt-in only (`TV_DOWNLEVEL=0`) and MUST NOT be the default production build path.

#### Scenario: Production build rewrites static chunks
- **WHEN** an operator runs the web production build with downlevel enabled
- **THEN** every JS chunk under `.next/static` is transformed for the Chrome 76 target (or `TV_CHROME_TARGET` if set)

#### Scenario: CSS unsupported features are rewritten or fallback-safe
- **WHEN** the downlevel pass processes CSS under `.next/static`
- **THEN** known Chrome-76-unsafe patterns that drop whole rules (`inset:` shorthand, `:is(`, `:where(`, bare `dvh` without `vh` fallback, `:focus-visible`) are rewritten or accompanied by safe fallbacks

#### Scenario: Layout-critical CSS math is fallback-safe for Chrome 76
- **WHEN** TV route CSS under `[data-tv-route]` (or TV layout root scale rules) uses `clamp()`, `min()`, or `max()` for layout-critical sizes
- **THEN** each such declaration is preceded by a static Chrome-76-valid fallback (`rem`, `px`, `vh`/`vw`, or plain `calc`) so Chrome 76 retains a usable size when math functions are ignored

### Requirement: Build-time verify gate for Chrome 76
The web production build SHALL run an independent verify step after downlevel that fails the build if any JS chunk fails to parse at the Chrome-76-safe ECMAScript level (acorn `ecmaVersion` ≤ 2019 unless empirically adjusted and documented) or if CSS still contains ungated unsupported tokens listed above. The verify step SHALL also fail (or enforce a documented dual-declaration convention) when TV layout CSS introduces ungated `clamp(`/`min(`/`max(` without a preceding static fallback for the same property.

#### Scenario: Unsupported syntax fails CI
- **WHEN** a dependency ships a client chunk that remains unparseable after downlevel
- **THEN** the verify step exits non-zero and the build fails

#### Scenario: Ungated TV CSS math fails CI
- **WHEN** `[data-tv-route]` production CSS contains a layout-critical `clamp(`/`min(`/`max(` declaration without a static fallback for that property
- **THEN** the verify step exits non-zero and the build fails

#### Scenario: Clean build logs success
- **WHEN** downlevel and verify both succeed
- **THEN** build logs report verify OK with chunk counts

### Requirement: Runtime polyfills load before app JS
The locale root layout SHALL load a guarded `tv-polyfills` script `beforeInteractive` so APIs required by the client that are missing on Chrome 76 and on Safari 12 / iOS 12 (including at least `String.prototype.replaceAll`, the post-Chrome-85 shims already used by the chrome85 stack, `Intl.PluralRules`, and `MediaQueryList` event-target methods) are available before application modules run. On modern browsers the shims MUST be no-ops when the native API exists. The script MUST remain JS-API-only (no layout/CSS polyfills).

#### Scenario: Polyfill script is present on TV route
- **WHEN** a client loads `/tv` (or a localized `/tv`)
- **THEN** the polyfill script is included before interactive application code

#### Scenario: Polyfill script is present on remote locale routes
- **WHEN** a client loads a locale document that is not `/tv` (for example `/` or `/vi`)
- **THEN** the same polyfill script is included before interactive application code

### Requirement: JS polyfills remain non-layout
The guarded `tv-polyfills` script SHALL continue to provide missing JavaScript APIs only. It MUST NOT be used as the mechanism for viewport density, root scale, or CSS layout polyfills (`clamp`, flex `gap`, etc.).

#### Scenario: Polyfills do not set density
- **WHEN** `tv-polyfills.js` runs on `/tv`
- **THEN** it does not assign TV density custom properties or rewrite stylesheet rules for scaling

### Requirement: TV HTML is not sticky-cached
The Next.js app SHALL send `Cache-Control: no-store, must-revalidate` for the `/tv` and `/:locale/tv` document routes so Smart TV private profiles do not keep a stale HTML shell across deploys. Hashed `/_next/static` assets MUST remain cacheable as today.

#### Scenario: Document headers on TV routes
- **WHEN** a client requests `/tv` or `/:locale/tv`
- **THEN** the response includes `Cache-Control: no-store, must-revalidate`

### Requirement: Support floor documented as Tizen 6.0 / Chrome 76
Operator-facing docs that describe web TV runtime compatibility SHALL state Tizen 6.0+ (~Chrome 76) as the floor and SHALL NOT claim chrome85-only as the sole supported web baseline. GitHub issue #6 acceptance SHALL be retargeted to chrome76 / Tizen 6.0 when this change lands.

#### Scenario: Standalone TV docs match floor
- **WHEN** an operator reads standalone TV / tizen web-runtime docs
- **THEN** they see Chrome 76 / Tizen 6.0 as the hosted-app compatibility floor

### Requirement: Intl.PluralRules shim when missing
When `Intl.PluralRules` is absent, `tv-polyfills.js` SHALL define a constructor such that `new Intl.PluralRules(locale).select(n)` returns `'other'` for any numeric `n` and does not throw. When `Intl.PluralRules` is already a function, the script MUST NOT replace it.

#### Scenario: Safari 12 PluralRules gap
- **WHEN** the polyfill script runs in an environment with no `Intl.PluralRules`
- **THEN** `new Intl.PluralRules('en').select(1)` returns `'other'`
- **AND** `new Intl.PluralRules('vi').select(2)` returns `'other'`

#### Scenario: Native PluralRules untouched
- **WHEN** the polyfill script runs where `Intl.PluralRules` already exists
- **THEN** the native constructor identity is unchanged

### Requirement: MediaQueryList EventTarget shim when missing
When `MediaQueryList.prototype.addEventListener` is not a function and `addListener` exists, `tv-polyfills.js` SHALL define `addEventListener` and `removeEventListener` that forward `change` listeners to `addListener` / `removeListener`. When `addEventListener` already exists, the script MUST NOT replace it.

#### Scenario: Legacy MediaQueryList
- **WHEN** a `MediaQueryList` has `addListener` but no `addEventListener`
- **AND** the polyfill script has run
- **THEN** `mq.addEventListener('change', fn)` calls `addListener(fn)`
- **AND** `mq.removeEventListener('change', fn)` calls `removeListener(fn)`

#### Scenario: Native MediaQueryList untouched
- **WHEN** `MediaQueryList.prototype.addEventListener` is already a function
- **THEN** the polyfill script does not replace that method
