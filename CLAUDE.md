# Cathedral Knights: notes for Claude and other coding agents

The app of Knights of Columbus Council 6540: an iPhone and iPad app with a
"Join the Knights" App Clip, a Mac app, an Android app, plus the council server
they talk to. Read this
before changing anything.

## Layout

- `ios/`: the app, built with XcodeGen from `ios/project.yml` (schemes
  `CathedralKnights`, with the App Clip, the Apple Watch app and unit tests,
  `CathedralKnightsWatch`, the Watch app and its complications on their own,
  `CathedralKnightsTV`, the Apple TV display with the same bundle ID,
  `CathedralKnightsMac`, the Mac app and its widgets with the same bundle ID, and
  `Screenshots`, `WatchScreenshots` and `MacScreenshots`, with the App Store
  screenshot UI tests, kept apart so Build doesn't need the live server). Every shared workflow runs with `working-directory: ios`;
  `fastlane/` and the docs stay at the top of the repo.
- `server/`: TypeScript (Hono) API on Cloudflare Workers + D1, in the
  council's Cloudflare account (or Docker with SQLite). Feeds to JSON,
  Wallet pass signing and updates, push, officer dashboard, where officers
  keep the roster (history, import, nightly backups to R2).
- `android/`: the Android app (Kotlin, Jetpack Compose), its own Gradle
  project with `android/CLAUDE.md` for its rules. Moved here with its history
  from CathedralKnights-Android (to be archived). Its workflows are
  the Android job in `build.yml`, `android-play.yml` and
  `android-play-assets.yml`, all with `working-directory: android`. iOS checks run only on changes to `ios/`
  (and `fastlane/`), Android's only on changes to `android/`.
- **One release ships both apps.** They share a version: the release commit
  bumps `MARKETING_VERSION` in `ios/project.yml` and `ckVersionName` in
  `android/gradle.properties` together (the **Versions** check fails if they
  differ), and the notes for both go in the top-level `CHANGELOG.md`; mark an
  entry "(Android)" or "(iPhone)" when it's only on one. Publishing the draft
  creates the `vX.Y.Z` tag, which runs **TestFlight** and **Google Play**.
- `branding/`: council logo, seal and icon.
- The roster lives in the server's database, kept on the dashboard's
  Roster tab, never here. CathedralKnights-Membership is the old archive.
- `README.md` is user documentation plus the server setup; `CHANGELOG.md`
  the release history; `PRIVACY.md` the privacy policy.

## Identifiers

Bundle ID `com.bismancatholic.cathedralknights` (`.Clip`), Pass Type ID
`pass.com.bismancatholic.cathedralknights`. They never change after the first
App Store release. The Team ID goes in the git-ignored
`ios/Config/Local.xcconfig`.

## Checks

The shared checks below (with `ios/` as the project folder:
`check_repo.py . --project-dir ios`), plus the server:

```
cd server && npm ci && npm run typecheck && npm test
```

## Conventions

- The app supports iOS 17 and later, not just 27, so older phones in the
  council still work. The Mac app needs macOS 15, the first that lets it
  share the `group.` App Group with its widgets. The Apple Watch app needs
  watchOS 10, which pairs with iOS 17. The Apple TV app needs tvOS 17.
- The Apple TV app is a display that shows `/api/display`, slides the server
  builds from the website (`server/src/feeds/display.ts`). Keep it free of
  sign-in and member data; change what the slides say on the server.
- The Watch app ships inside the iPhone app and never signs in: the iPhone
  sends it the member's card details (`WatchSync`, `WidgetShared/WatchContext.swift`),
  never the session. Its complications are the Lock Screen widgets'
  code (`CathedralKnightsWidgets/LockScreenWidgets.swift`). Keep the Officers
  tab off the Watch.
- The Mac app compiles the iPhone app's sources: keep iPhone-only APIs
  (UIKit, PassKit, Wallet, the share sheet) behind `#if os(iOS)` and use the
  helpers in `CathedralKnights/Services/Platform.swift`.
- The website (eCatholic) stays the source for events and news; officers keep
  posting there.
- Unlike the family apps, this app does send data to a server (the council's).
  Keep `PRIVACY.md` and `ios/CathedralKnights/Resources/PrivacyInfo.xcprivacy`
  in step with what the app and server store, and never commit member data.
- **Server** (tests, then deploys from `main`), **Versions** and **CodeQL** are
  the repo-specific workflows; the apps use the shared ones. CodeQL runs XcodeGen
  and builds the Apple apps itself (Swift only on pushes to `main`, weekly and by
  hand), so GitHub's default code scanning setup stays off.

## Open decisions

- None.

<!-- BEGIN BisMan-Catholic shared rules -->
<!-- This block is the same in every BisMan-Catholic repo. Edit it in
     BisMan-Catholic/.github (templates/CLAUDE.shared.md) and copy it to
     every repo; the Validate workflow's "standards" job checks it matches. -->

## Shared rules (every BisMan-Catholic repo)

### Releases

- The version lives in `MARKETING_VERSION` in `project.yml`. CI sets the
  build number (`CURRENT_PROJECT_VERSION`) to the workflow run number, so
  never bump it by hand.
- Versions follow [Semantic Versioning](https://semver.org): patch for fixes,
  translations, docs and CI; minor for new features, screens, widgets or
  intents; major when something users rely on is removed or their data has to
  be migrated in a way they'll notice.
- Check what is released before choosing a version:
  `git ls-remote --tags origin | awk -F/ '{print $3}' | sort -V | tail -1`
  (`sort -V`: plain sorting puts `v1.10.0` before `v1.9.0`). Never add
  changes to a released version. If `MARKETING_VERSION` has no tag yet, add
  to its CHANGELOG section instead of bumping again.
- In the release commit, named `Release X.Y.Z`, bump `MARKETING_VERSION` and
  write the notes directly under a new `## [X.Y.Z] - YYYY-MM-DD` heading in
  `CHANGELOG.md` (Keep a Changelog: Added, Changed, Deprecated, Removed,
  Fixed, Security), with that version's link at the bottom. There is no
  `## [Unreleased]` section. The standards check fails if one is present.
- Ask Donavan before every push. Push fast-forward only: never force-push,
  rebase or amend anything already pushed, or rewrite history in any other
  way.
- Pushing to `main` runs **Draft release**, which creates or refreshes a
  draft `vX.Y.Z` whose notes are just that version's CHANGELOG section and a
  Full Changelog link. **Donavan publishes the draft himself**; publishing
  creates the tag, and the tag runs **TestFlight**. Never create or push
  tags, publish releases, edit published releases, or run **App Store
  Release**.
- TestFlight first checks that the tag matches `project.yml` and the
  CHANGELOG and is on `main`. If it fails, fix it with a new patch release,
  not by moving the tag.

### Commits

- Author commits as `Donavan Becker <donavan.becker@icloud.com>` (set
  `git config user.name` / `user.email` in the clone). Credit an AI
  assistant with a `Co-Authored-By:` trailer if you like, never as the author.
- Subject lines are plain, imperative and say what changed for the user
  ("Show what's left in each category on the widget"). No `fix:`/`feat:`
  prefixes. Release commits are "Release X.Y.Z".
- Commit and push only when asked.

### CI (shared workflows)

- `.github/workflows/` holds thin callers of the reusable workflows in
  [BisMan-Catholic/.github](https://github.com/BisMan-Catholic/.github):
  `build.yml` (each scheme for its platform, package and unit tests),
  `validate.yml` (standards), `draft-release.yml`, `testflight.yml`,
  `app-store-release.yml` and, optionally, `screenshots.yml`. Don't add
  steps or other jobs to the callers. Use the shared workflow's inputs, or
  change the shared workflow so every app gets the improvement.
- The App Store Connect API key and Team ID are organization secrets
  (`ASC_KEY_ID`, `ASC_ISSUER_ID`, `ASC_KEY_P8`, `APPLE_TEAM_ID`), passed with
  `secrets: inherit`. Never write them, or a `.p8` file, into the repo.
- A workflow only this repo needs (a server deploy, a data sync) starts with
  `# Repo-specific: <why>`. Everything else is a shared caller.
- TestFlight archives are signed ad hoc and signed for the App Store at
  upload, so no Apple Development certificate is made. Don't switch a repo
  to `archive-signing: automatic` without a reason.
- The apps target the newest major OS (27) only, unless this repo's notes
  above say why it supports older ones. Changing the minimum means changing
  `project.yml`, the README's badge and Requirements, and a CHANGELOG entry
  together.

### Before saying work is done

Generate the project and build every target the way CI does:

```
xcodegen
xcodebuild build-for-testing -project <App>.xcodeproj -scheme <App> \
  -destination 'generic/platform=iOS Simulator' CODE_SIGNING_ALLOWED=NO
```

Also run the unit tests when the repo has them, build each other platform in
`build.yml`, and run the standards check:
`python <path to BisMan-Catholic/.github>/scripts/check_repo.py .`.
Without a Mac, say what couldn't be built.

### Code and docs

- Change `project.yml`, never a generated `.xcodeproj`, `Info.plist` or
  entitlements file. `DEVELOPMENT_TEAM` stays `YOUR_TEAM_ID` in git.
- Bundle IDs, App Group and iCloud container IDs, CloudKit record types and
  fields, App Intent identifiers and widget kinds never change after a
  release. Data model changes are migrations; when the CloudKit schema
  changes, say so in the CHANGELOG and remind Donavan to deploy it to
  Production before the TestFlight build is tested.
- Keep the privacy promise: no analytics, ads, tracking or third-party SDKs,
  and no data leaves the user's devices and iCloud except what they choose to
  share. When what the app accesses changes, update `PRIVACY.md` and
  `PrivacyInfo.xcprivacy` in the same commit.
- Never put personal details in the repo (README, CHANGELOG, code, tests,
  screenshots, demo data): no names, email addresses, Team IDs, account or
  device identifiers, or real health or financial data. Use placeholders.
- `README.md` is user documentation with the standard header (icon, name,
  promise, badges) and sections Features, Getting started, Privacy,
  Requirements, Support, Development, License. Use plain language and the
  names the app's UI uses.
<!-- END BisMan-Catholic shared rules -->
