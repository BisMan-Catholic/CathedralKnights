<p align="center"><img src="branding/shield-1024.png" width="128" alt="Cathedral Knights shield"></p>

<h1 align="center">Cathedral Knights for Android</h1>

<p align="center"><b>The Knights of Columbus Council 6540 app for Android phones and tablets.</b></p>

<p align="center">
  <a href="https://github.com/BisMan-Catholic/CathedralKnights/actions/workflows/build.yml"><img src="https://github.com/BisMan-Catholic/CathedralKnights/actions/workflows/build.yml/badge.svg" alt="Build"></a>
  <img src="https://img.shields.io/badge/Android-8%2B-blue" alt="Android 8+">
  <img src="https://img.shields.io/badge/price-free-brightgreen" alt="Free">
</p>

---

## Features

The same app as [Cathedral Knights for iPhone](https://github.com/BisMan-Catholic/CathedralKnights), from the same council server. Members get:

- **Calendar**: every event from [cathedralknights.church](https://cathedralknights.church), plus the Cathedral parish's events as *Parish Events*, with filters, Add to my calendar and subscribing in Google Calendar
- **Event reminders**: notifications chosen per category or per event, optionally the evening before too
- **Messages**: announcements from officers, sent as notifications. A dot marks the ones you haven't read; open one, or press and hold it, to mark it read or unread, or use *Mark All as Read*
- **News**: the past year of news posts from the council website, by month
- **Membership card**: the Council card in the app for everyone, plus the Assembly card for 4th degree, kept up to date as dues are paid, and *Add to Google Wallet* to carry them in Google Wallet
- **Dues**: when a member's dues are paid through, and whether he pays them automatically, with a link to manage that recurring payment or to pay online
- **Blessed Michael McGivney**: a tab on the Order's founder, with links to prayers, the Father McGivney Guild and reporting answered prayers
- **Catholic Resources**: the council website's resources page, with the day's readings, news, videos and radio
- **Join**: register as a new Knight or transfer in, and a QR code and invite link for members to share
- **Officers**: a tab only for council officers, with the officers' pages from the council server, signed in with their own officer account
- **About**: the version and build installed, with help and feedback links and the privacy policy, under More
- **Widgets**: Next Event, Council Message, Member Card and Council Overview on the home screen
- **Arrange Tabs**: pick which four tabs sit in the tab bar; the rest are under More

## Getting started

1. Install Cathedral Knights from Google Play.
2. Open the **Card** tab and sign in with your member number and last name, as the Council has them.
3. Allow notifications when asked, so event reminders and officers' announcements reach you.
4. Touch and hold your home screen, tap **Widgets** and pick a Cathedral Knights widget.

## Privacy

No ads, no analytics and no tracking. The only library from outside AndroidX and Kotlin's own is Google's Firebase Cloud Messaging, which delivers officers' announcements. The council's own server provides the calendar, news, messages and membership cards. See [PRIVACY.md](PRIVACY.md).

## Requirements

Android 8.0 or later.

## Support

Open an [issue](https://github.com/BisMan-Catholic/CathedralKnights/issues), or contact the council through [cathedralknights.church](https://cathedralknights.church).

## Development

Kotlin and Jetpack Compose, built with Gradle.

- `core/`: plain Kotlin shared by the app and its tests: the council server's data and client, the reminder planner, links into the app and the widgets' data. Its tests run on any computer with a JDK.
- `app/`: the Android app: screens, reminders (alarms), the background refresh and the Glance widgets.

```
./gradlew test                 # unit tests
./gradlew :app:assembleDebug   # debug APK
```

The server is in [CathedralKnights](https://github.com/BisMan-Catholic/CathedralKnights) (`server/`). The app talks to the address in `ckApiBaseUrl` in `gradle.properties`.

**Notifications from officers** use Firebase Cloud Messaging. Put the council's `google-services.json` (Firebase console › Project settings › Your apps) in `app/`, where git ignores it; without it the app builds and runs with those notifications off. For Google Play builds, save the file's contents as the `GOOGLE_SERVICES_JSON` secret in the CathedralKnights repo. The server sends the notifications once its `FCM_SERVICE_ACCOUNT` secret is set (see the [main README](../README.md)).

**Google Wallet cards** come from the council server, which signs each *Add to Google Wallet* link. The Card tab shows the button once the server's Google Wallet issuer is set up (see the [main README](../README.md)). The button is Google's own, from the Google Wallet brand guidelines (`res/layout/add_to_googlewallet_button.xml` and the `googlewallet` and `googlepay_button_background_image` resources it uses); keep them unchanged.

**CI.** The **Build** workflow's Android job runs the tests, Android lint and a release build on every push and pull request that changes `android/`. Each release ships both apps: publishing the draft release creates the `v<version>` tag, which runs **TestFlight** for iOS and **Google Play**, which uploads a signed bundle to internal testing. The signed AAB is also saved as a 30-day workflow artifact before upload, so it can be downloaded from the run if Play upload fails. Both workflows call shared workflows in [BisMan-Catholic/.github](https://github.com/BisMan-Catholic/.github), whose README lists the Google Play secrets.

**Google Play listing assets.** Run **Google Play assets** from the Actions tab to generate the app icon, feature graphic, and phone, foldable, 7-inch tablet, and 10-inch tablet screenshots. Download the run's artifact to review and upload the images manually. To generate them locally, run `python3 scripts/generate_play_store_graphics.py` and `bash scripts/capture_play_store_screenshots.sh`; this requires Pillow, Android CLI and the Android SDK. Check the screenshots with `python3 scripts/validate_play_store_screenshots.py`. Assets are written to the git-ignored `play-store-assets/` folder. The current Play icon and feature graphic are also kept in `branding/` (`play-icon-512.png`, `play-feature-graphic-1024x500.png`); regenerate them with the script whenever the launcher icon changes. Screenshots use synthetic demo content and do not contact the council server.

## License

© 2026 BisMan Catholic. All rights reserved.
