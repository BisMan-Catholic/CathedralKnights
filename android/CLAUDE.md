# Cathedral Knights for Android: notes for Claude and other coding agents

The Android app of Knights of Columbus Council 6540, the counterpart of the
iPhone app in [CathedralKnights](https://github.com/BisMan-Catholic/CathedralKnights),
which also holds the council server both apps talk to. Read this before
changing anything.

## Layout

- `core/`: plain Kotlin/JVM, no Android: the server's JSON models and client,
  the reminder planner, links into the app (`AppLink`, `AppTab`), the Resources
  link policy and the widgets' data. Everything testable lives here.
- `app/`: the Android app (Jetpack Compose): `AppModel` (state), `ui/`
  screens, `reminders/` (alarms), `work/` (6-hour refresh), `widgets/`
  (Glance), `data/` (Keystore-encrypted session, settings).
- `branding/`: the shield used in the README.
- The roster lives in the private repo CathedralKnights-Membership, never here.

## Identifiers

Application ID `com.bismancatholic.cathedralknights`. It never changes after
the first Play Store release. Neither do the notification channel IDs
(`reminders`, `messages`) or the widget receiver class names.

## Checks

```
./gradlew test
./gradlew :app:lintDebug :app:assembleDebug :app:bundleRelease
```

Google's Maven repository is needed for the `app` module. Where it can't be
reached, run `core` tests alone and say the app wasn't built.

## Conventions

- Keep feature parity with the iPhone app: same names in the UI, same server
  endpoints, same behavior. When the iPhone app gains a feature, port the
  logic to `core` with tests first.
- The app supports Android 8 (API 26) and later, so older phones in the
  council still work. Changing that means `app/build.gradle.kts`, the README
  badge and Requirements, and a CHANGELOG entry together.
- The website (eCatholic) stays the source for events and news.
- The app sends data only to the council's server. Keep `PRIVACY.md` in step
  with what the app and server store, and the Play Console data safety form
  with it. Never commit member data.
- No analytics, ads or tracking. Libraries are AndroidX, Kotlin, OkHttp,
  ZXing and Firebase Cloud Messaging (officers' messages only; no other
  Firebase product). Ask before adding another.
- Firebase settings come from the git-ignored `app/google-services.json`,
  read in `app/build.gradle.kts` (no google-services plugin). CI writes it
  from the repo secret `GOOGLE_SERVICES_JSON`. Never commit it.

## Releases

- This folder is the Android app inside the CathedralKnights repo, next to
  `ios/` and `server/` (it was the CathedralKnights-Android repo until it moved
  here with its history). Run Gradle from `android/`. The repo-wide rules are in
  the top-level `CLAUDE.md`.
- The version is `ckVersionName` in `gradle.properties`, and it always equals
  `MARKETING_VERSION` in `../ios/project.yml`: one release ships both apps (see
  the top-level `CLAUDE.md`). CI sets the version code (`ckVersionCode`) to the
  workflow run number plus 1000, so never bump it by hand.
- Semantic Versioning: patch for fixes, translations, docs and CI; minor for
  new features, screens or widgets; major when something users rely on is
  removed or their data has to be migrated in a way they'll notice.
- Check what is released before choosing a version:
  `git ls-remote --tags origin | awk -F/ '{print $3}' | sort -V | tail -1`
  (each `v<version>` tag is a release of both apps).
  Never add changes to a released version. If `ckVersionName` has no tag yet,
  add to its CHANGELOG section instead of bumping again.
- In the release commit, named `Release X.Y.Z`, bump `ckVersionName` together
  with `MARKETING_VERSION`, and write the notes under the new
  `## [X.Y.Z] - YYYY-MM-DD` heading in the top-level `CHANGELOG.md`
  (Keep a Changelog types), with that version's link at the bottom. No
  `## [Unreleased]` section.
- Ask Donavan before every push. Push fast-forward only: never force-push,
  rebase or amend anything already pushed.
- Donavan publishes the draft release himself; publishing creates the
  `v<version>` tag, which runs **TestFlight** and **Google Play** (internal
  testing, as a draft). Never create or push
  tags, publish releases, or promote builds in Play Console.

## Commits

- Author commits as `Donavan Becker <donavan.becker@icloud.com>`. Credit an
  AI assistant with a `Co-Authored-By:` trailer if you like, never as the
  author.
- Subject lines are plain, imperative and say what changed for the user. No
  `fix:`/`feat:` prefixes. Release commits are "Release X.Y.Z".
- Commit and push only when asked.

## CI

- The repo's `.github/workflows/` holds thin callers of the shared Android
  workflows in [BisMan-Catholic/.github](https://github.com/BisMan-Catholic/.github):
  the Android job in `build.yml`, `android-play.yml` and
  `android-play-assets.yml`, each with `working-directory: android`. Don't add
  steps to the callers; improve the shared workflow instead.
- The upload keystore and Play service account are organization secrets
  (`PLAY_UPLOAD_KEYSTORE`, `PLAY_UPLOAD_KEYSTORE_PASSWORD`,
  `PLAY_UPLOAD_KEY_ALIAS`, `PLAY_UPLOAD_KEY_PASSWORD`,
  `PLAY_SERVICE_ACCOUNT_JSON`), passed with `secrets: inherit`. Never write
  them, or a keystore, into the repo.

## Code and docs

- Never put personal details in the repo (README, CHANGELOG, code, tests,
  screenshots, demo data): no names, email addresses, account or device
  identifiers, or real member data. Use placeholders.
- `README.md` is user documentation with the standard header and sections
  Features, Getting started, Privacy, Requirements, Support, Development,
  License. Use plain language and the names the app's UI uses.
