# GNO Desktop Beta Rollout

Rollout checklist for the first public GNO Desktop Beta app.

## Current status

What exists in-repo today:

- app shell scaffold: `desktop/electrobun-shell/`
- app-level singleton/deep-link/file-association direction documented
- in-app onboarding, connectors, import preview, navigation, file lifecycle, and recovery slices

What is still external / missing:

- update feed host + release-channel metadata host

This doc is the handoff/checklist for desktop beta releases, so they need no tribal knowledge.

See also:

- [Packaging Matrix](PACKAGING.md)

## Windows packaging stance

Current recommendation:

- support `windows-x64` first
- ship a portable packaged artifact first
- defer MSI/installer polish until after runtime proof and tester feedback
- do not claim `windows-arm64` support yet

Windows proof should validate the packaged artifact, not just source checkout:

1. bundled Bun runtime inside the app
2. staged GNO runtime inside app resources
3. `gno doctor --json` inside packaged runtime
4. vendored `fts5-snowball.dll` load
5. `sqlite-vec` load
6. packaged shell startup/self-test

## Beta channel checklist

Before cutting a desktop beta:

1. `bun run lint:check`
2. `bun run typecheck`
3. `bun test`
4. `bun run docs:verify`
5. verify shell scaffold assumptions still match `desktop/electrobun-shell/README.md`
6. confirm app-level tabs, file lifecycle, recovery, connectors, and import flows on target release platforms:
   - macOS
   - Windows x64

## Signing prerequisites

Required before shipping a signed macOS beta:

- Apple Developer team and signing certificate
- notarization API key / app-specific credentials
- bundle identifier confirmation
- release storage location for signed artifacts
- the macOS entitlements file
  (`desktop/electrobun-shell/macos/gno-desktop.entitlements`), which grants the
  bundled Bun runtime `com.apple.security.cs.allow-jit` and
  `com.apple.security.cs.allow-unsigned-executable-memory`. Without them the
  signed app crashes on launch under the hardened runtime; macOS 27 specifically
  kills Electrobun Worker startup as `CODESIGNING / Invalid Page` when the
  executable-memory permission is absent. The release path asserts both before
  notarization and fails the build if either is missing.
- a clean-runner launch check after stapling. The credentialed packaging job
  mounts the final DMG, runs the packaged app self-test through `/api/status`,
  and rejects new Bun crash reports. Signing and notarization succeeding does
  not prove the app runs: see
  `desktop/electrobun-shell/distribution/macos-signing-checklist.md`.

Windows beta currently ships as an unsigned packaged zip artifact. Treat that as
the supported Windows beta distribution path until MSI/installer work lands.

## macOS / Linux stance

Current recommendation:

- macOS desktop is the primary desktop beta target
- ship signed/notarized macOS app bundles first
- Linux desktop should stay experimental until there is packaged-runtime proof
  on an explicit baseline distro
- if Linux desktop is offered, start with `linux-x64` on Ubuntu `22.04+`

## Update strategy

Current recommendation:

- use a **managed beta channel** first
- release notes and update instructions must explain:
  - where the app stores user data
  - whether the update is in-place or reinstall
  - rollback path if the beta is rejected

Until auto-update infra exists, updates should be treated as:

- support-guided reinstall with explicit version notes

## Rollback checklist

If a beta must be rolled back:

1. stop promoting the broken artifact
2. re-link the previous known-good artifact in the beta channel location
3. notify testers which version to reinstall
4. record affected flows, logs, and support bundle examples

## Support handoff

When a tester reports a desktop beta issue, ask for:

- exact app version
- install source / channel
- what file or deep link they opened
- exported support bundle once that feature lands
- whether the issue reproduces in plain `gno serve`

## Ownership boundary

GNO repo owns:

- rollout checklist
- support workflow
- shell config placeholders
- user-facing install/update docs

External credentials / infra own:

- signing
- notarization
- artifact hosting
- update feed hosting
