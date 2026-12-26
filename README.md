<p align="center"><img src="branding/shield-1024.png" width="128" alt="Cathedral Knights shield"></p>

<h1 align="center">Cathedral Knights</h1>

<p align="center"><b>The Knights of Columbus Council 6540 app for iPhone and iPad.</b></p>

<p align="center">
  <a href="https://github.com/BisMan-Catholic/CathedralKnights/actions/workflows/build.yml"><img src="https://github.com/BisMan-Catholic/CathedralKnights/actions/workflows/build.yml/badge.svg" alt="Build"></a>
  <a href="https://github.com/BisMan-Catholic/CathedralKnights/actions/workflows/validate.yml"><img src="https://github.com/BisMan-Catholic/CathedralKnights/actions/workflows/validate.yml/badge.svg" alt="Validate"></a>
  <img src="https://img.shields.io/badge/iOS-17%2B-blue" alt="iOS 17+">
  <img src="https://img.shields.io/badge/macOS-15%2B-blue" alt="macOS 15+">
  <img src="https://img.shields.io/badge/watchOS-10%2B-blue" alt="watchOS 10+">
  <img src="https://img.shields.io/badge/tvOS-17%2B-blue" alt="tvOS 17+">
  <img src="https://img.shields.io/badge/price-free-brightgreen" alt="Free">
</p>

---

## Features

Members get:

- **Calendar**: every event from [cathedralknights.church](https://cathedralknights.church), plus the Cathedral parish's events from [cathedralparish.com](https://cathedralparish.com) as *Parish Events*, with filters, Add to Calendar and one-tap subscribe
- **Event reminders**: local notifications chosen per category or per event, optionally the evening before too
- **Messages**: announcements from officers, sent as push notifications. A dot marks the ones you haven't read; open one, or swipe it, to mark it read or unread, or use *Mark All as Read*. Officers can schedule a message to start showing later and set when it expires
- **News**: the past year of news posts from the council website, by month
- **Membership card**: the Council card in Apple Wallet for everyone, plus the Assembly card for 4th degree, kept up to date as dues are paid. While dues are behind, the card is on hold; *I just paid my dues* gives a working card for the council's grace period while the payment is recorded
- **Dues**: when a member's dues are paid through, and whether he pays them automatically, with a link to manage that recurring payment or to pay online
- **Blessed Michael McGivney**: a tab on the Order's founder, with links to prayers, the Father McGivney Guild and reporting answered prayers
- **Catholic Resources**: the council website's [Catholic Resources](https://cathedralknights.church/resources) page, with the day's readings, Catholic news, Bishop Barron's reflections, videos and Catholic radio. Links to other sites open in Safari
- **Tap to Join**: an App Clip that opens from an NFC tag or QR code and takes a prospect straight to the council's registration form, and a *Tap to Join* button that opens the online council meeting while it's on
- **Officers**: for members the roster marks as council officers, a tab that opens the officers' dashboard. Officers sign in there with their own dashboard account and passkey or code, as in a browser, and *Download CSV* saves to Files
- **About**: the version and build installed, with help and feedback links and the privacy policy. On iPhone it's under More, on Apple Watch it's the last page, and the Apple TV shows its version on the pairing and start screens and while Play/Pause holds a slide
- **Widgets**: *Next Event* (the next event, the next three, or the week), *Council Message*, *Membership Card* (tap to open it in Apple Wallet) and *Council at a Glance* (upcoming events, the newest message and your dues) on the Home Screen, including the tall extra-large size on iOS 27; on the Lock Screen, *Next Meeting* counts the days to the next council meeting and *Next Event* shows what's next
- **On Apple Watch**: included with the iPhone app. The next events (tap one for when and where), the newest officers' messages, and your card's name, member number, degree and dues, which your iPhone sends once you've signed in there. On the watch face, *Next Event* and *Next Meeting* complications. Your Apple Wallet card is in Wallet on the watch too
- **On Apple TV**: included with the iPhone app. A digital display for the parish hall that loops the council's slides: the next council meeting, Knight and Family of the Month and of the Year with the news post's words and photo, every weekly men's group on one slide under its day, the monthly gatherings, upcoming events, each with its logo or picture from the website, and a QR code to join. A council officer pairs each Apple TV once by typing the code it shows, and it stays paired until it's unpaired. It keeps the last slides if the internet drops, and keeps the screen awake
- **On the Mac**: the same app in a window with a sidebar, included with the iPhone app. Drag the sidebar's sections into the order you want (right-click one for *Reset Sidebar Order*). Add to Calendar puts events straight into Calendar, Download CSV on the Officers tab saves to Downloads, and the widgets go on the desktop or in Notification Center, and every widget also comes in the wide extra-large size, and in the tall one on macOS 27. Apple Wallet cards are added from the iPhone

The website stays the source for events and news. The app reads its calendar feed (`/icalendar1.ics`) and news RSS, plus the website's older news pages, and the server keeps each post it reads for a year so News always reaches back a whole year,
so officers keep posting on eCatholic as usual. The *Resources* tab shows the website's Catholic Resources page itself
(`LINK_RESOURCES` on the server), so it changes as soon as officers edit that page.
Parish events come from the parish site's own feed (`PARISH_CALENDAR_ICS_URL`, set it to `off` to hide them). An event
posted on both sites with the same title and start time shows once, as the council's. Parish events are off for
reminders until a member turns them on.

```
ios/       SwiftUI app + "Join the Knights" App Clip, Apple Watch, Apple TV and Mac apps (XcodeGen project)
server/    TypeScript (Hono) API: feeds → JSON, Wallet pass signing + updates, push, officer dashboard
           Runs on Cloudflare Workers + D1 (src/worker.ts) or in Docker with SQLite (src/index.ts)
branding/  Council logo, seal and app icon
```

The roster lives on the council server and officers keep it on the dashboard's **Roster** tab, so member data never
lives in this repo. (It used to be kept in the private repo
**[CathedralKnights-Membership](https://github.com/BisMan-Catholic/CathedralKnights-Membership)**, now an archive.)

## Getting started

1. Install Cathedral Knights from the App Store.
2. Browse the calendar, messages and news right away. To see your membership card and dues, sign in with your member number and last name.
3. Add your Council card (and Assembly card, for 4th degree) to Apple Wallet from the **Card** tab.
4. Choose which events to be reminded about, and allow notifications for officers' announcements.
5. Add the council's widgets to your Home Screen or Lock Screen: touch and hold an empty spot, tap **Edit** › **Add Widget**, and search for Cathedral Knights. On a Mac, Control-click the desktop, choose **Edit Widgets** and search for Cathedral Knights.

On Apple Watch, install Cathedral Knights from the Watch app on your iPhone if it isn't there already, then sign in on your iPhone to see your card. Add *Next Event* or *Next Meeting* to a watch face: touch and hold the face, tap **Edit**, and pick a complication from Cathedral Knights.

On Apple TV, install Cathedral Knights from the App Store on the Apple TV and open it. It shows a six-digit pairing code that changes every 30 seconds: an officer types it, with a name for the TV, on the dashboard's Slides tab under TVs, and the slides start within a few seconds. The TV stays paired until an officer unpairs it there. Press left or right on the remote to move between slides, and Play/Pause to hold one. The slides come from the council website: post a meeting or event on the calendar, or a news post titled like "January 2027 Knight of the Month announced" or "2026 Knight of the Year announced" with the photo, and it shows up within about 15 minutes.

Not a Knight yet? Tap **Join** (or scan the council's Tap to Join tag or QR code) to open the council's registration form. A Brother Knight follows up with next steps.

## Privacy

Cathedral Knights has no ads, analytics or tracking. Signing in checks your member number and last name against the council roster, which the council keeps on its own server; your membership card and dues come from there. Tap to Join opens the registration form on the council's website. Event reminders stay on your phone, and the widgets only show what the app already has on it. Read the full [privacy policy](PRIVACY.md).

## Requirements

- iPhone or iPad with iOS or iPadOS 17 or later, so older phones in the council still work
- Mac with macOS 15 or later, for the Mac app
- Apple Watch with watchOS 10 or later, paired with an iPhone that has the app, for the Watch app
- Apple TV with tvOS 17 or later, for the Apple TV display
- A member number, to sign in for the membership card and dues

## Support

Found a bug or have an idea? [Open an issue](https://github.com/BisMan-Catholic/CathedralKnights/issues). Please don't post member numbers or other personal details.

---

## Development

The iOS app and the Mac app (scheme `CathedralKnightsMac`, the same bundle ID, so one App Store record) are in `ios/`, and the council server in `server/`. iOS builds, TestFlight uploads, screenshots and App Store submissions use the shared workflows in [BisMan-Catholic/.github](https://github.com/BisMan-Catholic/.github) (with `working-directory: ios`); the server has its own **Server** workflow, which tests it and deploys it.

### How the pieces fit

```
cathedralknights.church (eCatholic) ──ics/rss──▶ server ◀──roster edits── officers on /admin (nightly backup to R2)
                                                 │  ▲
                        APNs (messages + Wallet) │  │ /api, /wallet, /join, /card, /admin
                                                 ▼  │
                                  iPhone app · App Clip · Apple Wallet · Safari
                                  Android app · Google Wallet
```

The Android app lives in [`android/`](android/), with its own [README](android/README.md).

| URL on the server | What it is |
|---|---|
| `/api/*` | JSON for the app (events, news, messages, member sign-in, passes, push registration) |
| `/api/display` | The Apple TV display's slides, built from the website, for a paired TV (see [Apple TV display](#apple-tv-display)) |
| `/api/display/pair/start`, `/api/display/pair/status` | An Apple TV asks for a pairing code, then whether an officer has paired it |
| `/wallet/v1/*` | Apple Wallet web service, so cards update themselves |
| `/wallet/google/*` | Emblems for Google Wallet cards, which Google fetches |
| `/card` | Get the Wallet card from Safari, or Google Wallet on an Android phone (no app needed) |
| `/join` | Tap to Join target for NFC tags / QR codes; opens the App Clip on iPhone, a web form elsewhere |
| `/v/<serial>` | Page an officer sees when scanning the QR code on a card ("In good standing") |
| `/.well-known/assetlinks.json` | Lets the Android app open `/card`, `/messages`, `/events` and `/dues` links itself |
| `/admin` | Officer dashboard: **Overview** (roster, dues and who owes them, highest balance first, Wallet, app and Tap to Join counts, and Tap to Join requests; with **Arrange**, each officer moves, widens or hides their own Overview's cards), **Roster** (add and edit members, record dues, the waiting list, change history, import and backups), **Messages** (post messages with push now, or schedule them with an *Active from* time and an *Expires* time, and edit them; send one to some members with the Roster's groups, degree, type and class, pin one to the top, add a picture from the Slides tab's library, send a reminder before the event it's about, and see how many phones opened each), **Slides** (what the Apple TV display shows, with a preview), and officer accounts (see [Officer accounts](#officer-accounts)) |
| `/admin/roster/sync` | Old Sync roster from the Membership repo; turns itself off once officers edit the roster on the dashboard |

### Apple TV display

The Apple TV app loops slides that the server builds from what officers already post on the website, so nothing is
made twice:

- **Next Council Meeting:** the next calendar event named "Council Meeting" (not the officers' meeting), with the meeting's picture on the website or a logo from the Slides tab's pictures.
- **Knight and Family of the Month, Knight and Family of the Year:** news posts whose titles say so, such as
  "January 2027 Knight of the Month announced" or "2026 Knight of the Year announced". The name comes from the
  post's sentence ("… has been chosen as …", "… is the …", "Congratulations to …"), the slide shows the post's own words, and the photo comes from the post, in
  either place eCatholic keeps it (in the post's text, or as its featured image). Winners are saved, so a Knight of
  the Year stays up after the post leaves the 20-post news feed. A month's award shows until two months after its
  month, a year's award through the next year.
- **Weekly and monthly groups:** events that repeat every week (all on one slide, under their day) or every month, each with its day, time and logo from its event page.
- **Upcoming events:** the next six one-time events, each with the picture from its page on the website.
- **Calling all Cathedral Men!:** the council meeting logo and a large QR code that the TV makes for `/join`, or one from the Slides tab's pictures.
- **Custom slides:** slides officers make on the Slides tab, with their own text, pictures and QR codes, or a whole slide made somewhere else (like a flyer or a slide from Proclaim), each placed first, last or after a kind of slide.

The dashboard's **Slides** tab has four tabs of its own:

- **Edit:** a layout editor for each kind of slide and each custom slide. Officers drag and resize its parts (text,
  pictures, a QR code, the group boxes) and change their words, size, color and alignment. Words in braces, like
  `{date}` or `{heading}`, fill in from the website. Reset brings back the standard layout. Below it, officers set
  how many seconds each slide stays up (5 to 120) and turn each kind of slide on or off.
- **Preview:** the loop as the TV shows it.
- **Pictures:** up to 40 pictures (PNG or JPEG, up to 1.4 MB each; whole slides look best at 1920 × 1080 pixels) that
  the editor picks from, each showing which slides use it.
- **TVs:** pairs an Apple TV by the code it shows and a name for it, and lists the paired TVs, with who paired each
  one and when it last asked for slides, to rename or unpair.

A TV that isn't paired asks the server for a pairing request and shows a six-digit code worked out from the request's
secret every 30 seconds, like an authenticator app. When an officer types the code on the TVs tab, the TV, which asks
every few seconds, collects a token of its own (the server keeps only its hash) and sends it with every request for
slides. A code runs out after 10 minutes; then the TV waits for a press of the remote's Select button before it asks
for a new one. A code that matches more than one TV waiting to pair pairs neither. An unpaired TV hears so the next
time it asks for slides, forgets the slides it kept, and shows a pairing code again.

The server sends each slide's layout filled in with its content, and the TV and the preview draw it the same way:
parts placed by percentages of the screen, each part's text made smaller until it fits. Every officer can see the
tab; read-only officers can't change it. Until it's saved, `DISPLAY_SLIDE_SECONDS` (12) and `DISPLAY_JOIN_SLIDE` apply.
`DISPLAY_REFRESH_SECONDS` (900) sets how often the TV asks for new slides, so a change reaches it within about 15
minutes.

### Membership cards and dues

- Members sign in with **member number + last name**. Both must match the roster.
- A card is issued only when dues are current. Paid through `2026` → *Dues paid to December 31, 2026*, and the card is valid until the end of that day (Central), plus the dues grace period. An admin sets the grace period on the dashboard's **Settings** tab (31 days keeps cards good through January 31, while the new year's dues are recorded); saving it sends every card its new date. Until it's set there, `DUES_GRACE_DAYS` (0) applies.
- A member who's behind on dues can still sign in to the app (1.5 and later), but his card is held: the app shows his dues and balance instead, with *Pay Dues Online* and *I just paid my dues*. Tapping it gives him a card good for the grace period from that day, once for each year he owes; it ends sooner if an officer records the dues, after which the card goes by the year paid. The Roster tab marks him *Says he just paid*, his page and history show when he tapped it, and the Overview counts it. With no grace period set, the button isn't offered. Older versions of the app, and the web card form, still turn him away with the dues message.
- When an officer records 2027 dues on the Roster tab, the server pushes the update and the card in Wallet changes to *December 31, 2027* on its own, with a "thank you, Brother" notification.
- Unpaid cards show as expired. Members removed from the roster or marked inactive get their cards voided.
- Officers tick **Council officer** on a member's page and tick each office he holds, like Grand Knight and Trustee, or type any other under *Other offices* (the roster's `officer` and `officer_title` columns; an import can list several offices in `officer_title`, separated by commas or semicolons). His offices take the place of *Member* above his name on the council card, in Apple and Google Wallet, or just his highest office when they don't all fit, and all of them are on the back as *Council offices*. For a 4th degree member, *Assembly offices (4th degree)* has a box for each assembly office, like Faithful Navigator and Faithful Scribe, plus *Other assembly offices* (the roster's `assembly_officer_title` column). They go on his Assembly card only, in the same way, and on its back as *Assembly offices*; a member who isn't 4th degree can't hold one. The member page shows a preview of his card beside the Details form, redrawn as the form changes.
- A Knight of another council can be carried as a **guest** (the roster's `guest` column, or *Guest from another council* on his page, with his own council's number). He keeps his card and app sign-in, but his card shows only his name, member number, council number and status (a 4th degree guest with an assembly number also gets the Assembly card, with his assembly number), never runs out on its own, and is voided when an officer marks him inactive. Guests aren't counted as members or in dues on the Overview, get no council message notifications, and are never listed as missing from an imported file.
- Honorary Life members (member class `L`) are kept paid through next year with a $0 balance, so their cards never run out while the new year's billing is recorded. Saving one on the dashboard, or importing him, sets that, and every night the server moves them on once the year turns, sending their cards the new date. A member on recurring dues keeps the paid-through year that's recorded (his next payment is January 1 of the year after it), and his card stays good a year past it: paid through 2026, his card is good through 2027, plus the grace period. The Roster tab's Class column shows *Regular*, *Honorary* or *Honorary Life*.
- Imports read the KofC billing extract as it comes, including *Dues Paid Through* written as a date like `12-31-2026` (only the year is kept). A blank *Dues Paid Through*, as for a member who hasn't paid in years, keeps the year already on his roster row.
- Imports read the KofC fraternal extract as it comes too, including both *Years of Continuous Service* columns. A file without a degree column, like the fraternal extract, sets each member's degree from his highest degree date, and only ever raises it, since an older record can be missing a date.
- Every card has a QR code that officers can scan to check standing. The Android app shows the same QR code on its Card tab. Turn it off with `PASS_VERIFY_BARCODE=false`.
- The cards also show the roster's optional details from the KofC extract, in Apple and Google Wallet alike: the `clergy_status` title (such as Father) before the name, *Member since* (the year of `first_degree_date`) on the front, and on the back the member type and class, First and Fourth Degree dates, council service, assembly service (Sir Knights only) and the dues and assessments balance. A blank column is left off the card.
- The **Dues** tab reads the roster's optional `recurring_dues` column. Members marked `yes` see that they pay automatically, with a *Manage* link (`LINK_MANAGE_PAYMENTS`, the council site's payments page). Everyone else gets *Pay Dues Online* (`LINK_DUES`).

**Emblem artwork:** the Wallet card thumbnails in `server/assets/passes/` and the `Emblem*` images in the app's asset
catalog are the official Knights of Columbus and Fourth Degree emblems from the Order's brand assets page, used under
its emblem guidelines.

### Setup

#### 1. Apple Developer (one time)

In Certificates, Identifiers & Profiles:

1. **App ID** `com.bismancatholic.cathedralknights` with Push Notifications, Associated Domains, Wallet and App Groups.
2. **App Clip ID** `com.bismancatholic.cathedralknights.Clip`, with Associated Domains.
3. **Widgets App ID** `com.bismancatholic.cathedralknights.Widgets` and **App Group** `group.com.bismancatholic.cathedralknights`,
   with the group on both the app and the widgets, for iOS and macOS. Turn on the macOS platform for the app in App Store
   Connect, so the Mac app uploads to the same record. The app shares events, messages and the signed-in member's card
   details with its widgets there.
4. **Pass Type ID** `pass.com.bismancatholic.cathedralknights`. Make the key and request on your Mac, upload
   `pass.csr` under the Pass Type ID's **Create Certificate**, then convert what Apple gives back:
   ```sh
   openssl req -new -newkey rsa:2048 -nodes -keyout pass-key.pem -out pass.csr -subj "/CN=Cathedral Knights Pass"
   openssl x509 -inform der -in pass.cer -out pass-cert.pem
   curl -sO https://www.apple.com/certificateauthority/AppleWWDRCAG4.cer
   openssl x509 -inform der -in AppleWWDRCAG4.cer -out AppleWWDRCAG4.pem
   ```
5. **APNs key** (`.p8`, Sandbox & Production) for app notifications. Apple lets you download it once.

If you use different identifiers, change them in `ios/Config/Base.xcconfig` and the server `.env`.

#### 2. Server on Cloudflare Workers (recommended)

The server runs in the council's own Cloudflare account at **https://cathedralknights.app**,
free for a council this size, and GitHub deploys it (the Deploy job in `.github/workflows/server.yml`, after its tests) on every push to `main`
that touches `server/`. The website's DNS stays with eCatholic.

One-time setup, in **GitHub › Settings › Secrets and variables › Actions**:

| Kind | Name | Value |
|---|---|---|
| Variable | `CLOUDFLARE_ACCOUNT_ID` | the council's Cloudflare account ID |
| Variable | `D1_DATABASE_ID` | ID of the `cathedralknights` D1 database |
| Secret | `CLOUDFLARE_API_TOKEN` | token limited to the council account (Workers, D1, SSL and Certificates, and Workers Routes on the `cathedralknights.app` zone) |
| Secret | `APPLE_TEAM_ID` | your Team ID |
| Secret | `PASS_SIGNER_CERT` / `PASS_SIGNER_KEY` / `APPLE_WWDR_CERT` | contents of `pass-cert.pem`, `pass-key.pem`, `AppleWWDRCAG4.pem` |
| Secret | `APNS_KEY_ID` / `APNS_KEY` | APNs Key ID and the contents of the `.p8` file |
| Secret | `FCM_SERVICE_ACCOUNT` | optional: the whole JSON key of a Firebase service account, for Android notifications (see below) |
| Variable | `GOOGLE_WALLET_ISSUER_ID` | optional: the council's Google Wallet issuer ID, for Google Wallet cards on Android (see below) |
| Secret | `GOOGLE_WALLET_SERVICE_ACCOUNT` | optional: the whole JSON key of the service account that issues Google Wallet cards |
| Secret | `ADMIN_PASSWORD` / `ROSTER_SYNC_TOKEN` | `openssl rand -hex 32` for each |
| Variable | `ANDROID_CERT_SHA256` | optional: the app signing key's SHA-256 from Play Console › App integrity, so Android links open the app |

Then run **Actions › Server › Run workflow** with *Upload the Pass Type ID certificate* ticked once,
set the `WALLET_MTLS_CERT_ID` variable to the ID it prints, and run it again. That lets the server push card
updates to Wallet. As a backup, the app also refreshes the cards already in Wallet each time it opens.

**Android notifications** go through Firebase Cloud Messaging. In the [Firebase console](https://console.firebase.google.com),
create a project for the council and add an Android app with package `com.bismancatholic.cathedralknights`. Then, in
**Project settings › Service accounts**, choose **Generate new private key** and paste the whole downloaded JSON file into the
`FCM_SERVICE_ACCOUNT` secret. The Android app's own Firebase file (`google-services.json`) is set up in the Android repo.

**Google Wallet cards** give Android phones the same Council and Assembly cards. Once set up, the Android app's
**Card** tab and `/card` on an Android phone show **Add to Google Wallet**, and roster changes update saved cards.

1. Create an issuer account for the council in the [Google Pay & Wallet Console](https://pay.google.com/business/console/)
   and put its issuer ID in the `GOOGLE_WALLET_ISSUER_ID` variable.
2. In the [Google Cloud console](https://console.cloud.google.com), enable the
   [Google Wallet API](https://console.cloud.google.com/apis/library/walletobjects.googleapis.com), create a service account,
   and under **Keys** create a JSON key. Paste the whole file into the `GOOGLE_WALLET_SERVICE_ACCOUNT` secret.
3. In the Pay & Wallet Console, under **Users**, invite the service account's email address with the **Developer** access level.
4. Run **Server**, add a card from an Android phone to check it, then request publishing access in the console.
   Until Google approves it, only the console's own users and test accounts can save cards. If Google turns the
   server down (for example, the service account isn't invited yet), the app and `/card` show Google's own reason.

`cathedralknights.app` is a zone in the same Cloudflare account, and `server/wrangler.toml` attaches it to the
Worker as a custom domain. The Worker also stays at `https://app.cathedralknights.workers.dev`, because app
versions 1.0 and 1.1 and the cards already in Wallet use that address.

Local test in the real Workers runtime: put test values in `server/.dev.vars` (git-ignored), then
`npx wrangler d1 migrations apply cathedralknights --local && npm run cf:dev`.

#### 2b. Server in Docker (alternative)

```sh
cd server
cp .env.example .env        # fill in Team ID, passwords, tokens (never commit .env or secrets/)
docker compose up -d --build
```

`docker-compose.yml` runs the server next to a **Cloudflare Tunnel**, so it can live on any always-on machine
and be published at `https://cathedralknights.app` without opening ports.

Generate secrets with `openssl rand -hex 32` for `ROSTER_SYNC_TOKEN` and a long `ADMIN_PASSWORD`.

Local development: `npm install && npm run dev`, then `npm test` (uses synthetic members and throwaway certificates).

#### Officer accounts

The first sign-in to `/admin` uses the shared officer login: user name `officer` (or `ADMIN_USER`) and the
`ADMIN_PASSWORD` secret. On the **Officers** tab an admin adds other officers: the server makes a temporary password to
pass along, and the officer chooses their own the first time they sign in. **New password** gives an officer a new
temporary one, and **Remove** signs them out and ends their access. Passwords are stored hashed (PBKDF2), and an
officer is signed out after 30 minutes without activity, or 12 hours after signing in, whichever comes first. Every
signed-in officer can see the **Roster** tab, dues balances included, so add only officers who need it for council
business.

Every officer, the shared login included, must set up two-step verification on the **Account** tab before they can use
the dashboard. Each officer chooses their main method and can add the other as a backup:

- **Passkey:** Face ID, Touch ID, Windows Hello or a security key. A passkey works only on the address it was made on,
  so officers should use `https://cathedralknights.app/admin` (the address in `PUBLIC_URL`).
  With a passkey an officer can also press **Sign in with a passkey** on the sign-in page, or pick it from the user
  name box, and sign in with no user name or password: a passkey that checks it's them with Face ID, a fingerprint or a
  PIN counts as both steps. A passkey added before this came in may not show up there; adding it again on the
  Account tab fixes that.
- **Authenticator app:** a 6-digit code from an app such as the Passwords app, Google Authenticator or 1Password, with
  eight one-time backup codes.

An officer has 24 hours after choosing their own password to set up two-step verification. After that their password
alone can't sign in, so someone who learned it can't set up their own: an admin gives them a new temporary password (or,
if they had two-step before, resets it), which starts the 24 hours again. The Officers tab says when an officer's time
ran out.

Too many wrong passwords lock a user name for 15 minutes, from any address, as well as each address on its own.

On the Officers tab each officer can be given:

- **Admin:** every permission, including marking members inactive, the waiting list and making other admins. Only an
  admin can make, change or remove an admin.
- **Import roster:** the officer sees **Import** on the Roster tab and can import a roster file.
- **Backups:** the officer sees **Backups** on the Roster tab and can back up now, download a backup and restore one.
  Like an import, a restore can mark members missing from the backup inactive.
- **Manage officers:** the officer sees the Officers tab and can add officers, give new temporary passwords, reset
  two-step, remove officers and set the other permissions, for officers who aren't admins.
- **Read only:** the officer can see every tab, member, dues balance and change history, and download the roster, but
  can't change anything: forms are greyed out and anything sent is refused. They can still change their own password
  and sign-in steps on the Account tab. Read only takes the place of the other permissions.

Nobody can change their own account on the Officers tab. A change applies on the officer's next page, with no need to
sign in again.

**Turning off the shared login:** once at least two officers are admins, each with their own password and two-step
verification, an admin can press **Turn off the shared login** on the Officers tab. Anyone signed in with it is signed
out, and from then on only officers with their own accounts can sign in. You can then remove the `ADMIN_PASSWORD`
secret in GitHub. While it's off, the server keeps at least two admins: it won't remove an admin or take Admin away if
that would leave fewer.

If an officer loses their phone or passkey, an admin (or an officer who can manage officers, for officers who aren't
admins) presses **Reset two-step** on the Officers tab, and the officer sets it up again within 24 hours. If the
shared login is still on and loses its two-step with no backup codes, or every admin is locked out after it's off, set a
new `ADMIN_PASSWORD` secret and run **Server**: a new password resets the shared login's two-step verification
and turns the shared login back on.

#### 3. The roster

Officers keep the roster on the dashboard's **Roster** tab:

- **Every officer** can add a member, edit his details, record dues, and keep the list of men waiting for a member
  number. When a number comes, entering it moves him onto the roster. **Download CSV** saves a copy in `roster.csv`'s
  columns.
- **Admins** alone can mark a member inactive (which voids his cards) or reactivate him and take someone off the
  waiting list. Importing a file is for admins and officers given **Import roster**, and backups for admins and
  officers given **Backups**.
- **Import** takes the Knights of Columbus member export or a roster CSV. Rows are matched by member number, a file
  changes only the columns it has, and columns the roster doesn't keep (addresses, phone numbers, email) are dropped.
  A preview shows new members, changes and members missing from the file, and nothing is saved until **Apply**.
- **Changes** lists who changed what and when, and each member's page shows his own history.
- Every save updates the member's cards in Apple and Google Wallet right away.

**Nightly backups:** create a private R2 bucket in the council's Cloudflare account, set the `ROSTER_BACKUP_BUCKET`
variable to its name and run **Server**. Every night the server saves the roster and the waiting list there
and keeps 90 days; admins, and officers given **Backups**, can download or restore one from **Backups** on the
Roster tab. In Docker, backups go
to `BACKUP_DIR` (default: a `backups` folder beside the database).

The first time an officer changes the roster on the dashboard, the old Sync roster from CathedralKnights-Membership
stops being accepted, so it can't undo dashboard edits.

#### 4. iOS app

```sh
brew install xcodegen
cd ios
cp Config/Local.xcconfig.example Config/Local.xcconfig   # your DEVELOPMENT_TEAM (git-ignored)
xcodegen generate && open CathedralKnights.xcodeproj
```

Minimum iOS 17, so older phones in the council still work.

#### 5. Tap to Join (App Clip)

1. In App Store Connect, add an **App Clip experience** for `https://cathedralknights.app/join`
   (title *Join the Cathedral Knights*, action *Open*).
2. Write NFC tags with `https://cathedralknights.app/join?src=nfc` and print QR codes for
   `…/join?src=qr` for the narthex, the parish ministry fair and the breakfast tables. Officers can also pull
   up the QR code in the app's **Join** tab and show it to the man in front of them.
3. The App Clip and the app's **Join** tab open the registration forms on the council's website, so requests
   arrive there. The server doesn't take or keep join requests.

#### 6. On the website

Add a **Get the App** button and an **Add your card to Apple Wallet** link (`https://cathedralknights.app/card`)
to the `/membership-card` page, whose paper-card form is currently closed.

### Notes

- The ICS feed has no per-event URLs, so "View on website" opens the calendar page. Online-meeting links
  (Google Meet, Zoom, Teams) are found in event descriptions and become **Tap to Join** from 15 minutes before
  the meeting until it ends.
- Weekly men's groups are off by default for reminders. Members can switch them on.
- Messages posted in `/admin` reach every phone with the app, unless the officer picks who it's for: then only members signed in to the app who match see it and get its notification and reminder. eCatholic's own "Stay Connected" email/text
  groups are separate and still work.

## License

© 2026 BisMan Catholic. All rights reserved.
