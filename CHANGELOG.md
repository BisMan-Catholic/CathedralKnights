# Changelog

All notable changes to Cathedral Knights (iPhone, iPad, Mac and Android) are documented here. One release ships every app under the same version; Android's history from before it joined this repository is in [android/CHANGELOG.md](android/CHANGELOG.md). The format
follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions
follow [Semantic Versioning](https://semver.org/).

## [1.6.0] - Unreleased

### Added
- Officers with a passkey can press *Sign in with a passkey* on the dashboard's sign-in page, or pick their passkey from the user name box, and sign in with no user name or password
- The wide extra-large widget size on the Mac for *Council Message*, with the newest message in full beside the two before it, and *Membership Card*, with your card beside your dues
- The tall extra-large widget size on the Mac with macOS 27, for every widget
- The Assembly card in the app shows a Sir Knight's Fourth Degree assembly offices, like Faithful Navigator, above his name, as his Apple and Google Wallet Assembly cards do. They never show on his Council card
- *News* is its own tab, with the past year of news posts from [cathedralknights.church](https://cathedralknights.church) grouped by month
- A dot marks each officers' message you haven't read. Opening a message marks it read; swipe it (on Android, press and hold it) to mark it read or unread, or tap *Mark All as Read*. Which messages you've read stays on your device
- A council message's link can be an email address or a phone number: tapping *Email* opens your email app and *Call* starts a call
- Officers can schedule a message to start showing at a later time, with its notification sent then, and give it a time to expire, after which it leaves the app, the widgets and Apple Watch
- A pinned officers' message stays at the top of *Messages*, and the widgets, until it expires, marked with a pin
- An officers' message can show a picture, and the event it's about, with a second notification as a reminder before the event
- Officers can send a message to some members only, like officers or 4th degree members: it shows, with its notifications, to those members while they're signed in
- Officers see how many phones opened each message. Opening one sends the council's server a random code made on your device, never your name or member number
- On the Mac, drag the sections in the sidebar into the order you want, as *Arrange Tabs* does on iPhone and iPad. Your Mac keeps that order, and right-clicking a section and choosing *Reset Sidebar Order* puts them back
- An *About* tab on iPhone, iPad, Mac and Android, like the ones in Two Cents and Cana: the version and build installed, with help and feedback links and the privacy policy. On iPhone it's under More, and on Apple Watch it's the last page, after your card. The Apple TV shows its version and build at the bottom of the pairing and start screens, and while Play/Pause holds a slide

### Changed
- *Messages* shows only officers' messages; the website's news moved to the new *News* tab
- Importing the KofC fraternal extract on the dashboard reads both *Years of Continuous Service* columns, and raises each member's degree to his highest degree date
- A blank *Dues Paid Through* in an imported billing extract keeps the member's paid-through year on the roster, rather than stopping the import

### Security
- The council's server keeps a 90-day activity log of officer sign-ins and failed tries, changes to officer accounts and two-step verification, roster downloads, imports, backups and restores, and failed card sign-ins in the app and on the website, with the time, internet address and device of each. Admins see it on the dashboard's new *Activity* tab. It never holds a password or code, or the member number and last name typed in a failed card sign-in
- The council's server keeps what it uses to notice a new shared officer password with the same slow hashing as officers' passwords, and strips website tags more thoroughly when it turns event and news posts into text
- Wrong passwords for one officer user name are limited across every address, not just per address, so guesses spread over many addresses stop too
- An officer has 24 hours after choosing their password, or after an admin resets their two-step, to set up two-step verification. After that a password alone can't add an authenticator app or passkey, and an admin gives them a new temporary password
- Member sign-in in the app and on the website pauses for the rest of the hour after 60 failed tries from any addresses, so nobody can try many member numbers with common last names. Members already signed in aren't affected
- Roster, waiting list and backup downloads mark cells that a spreadsheet would run as a formula, so they open as text. Importing such a file takes the mark off again
- The council's server limits how many devices one address can sign up for notifications in an hour

## [1.5.0] - 2026-12-20

### Added
- Cathedral Knights for Apple Watch (watchOS 10 or later), included with the iPhone app: the next events (tap one for when and where), the newest officers' messages, and your card's name, member number, degree and dues, sent from your iPhone once you've signed in there
- *Next Event* and *Next Meeting* complications for the watch face
- The wide extra-large widget size on the Mac desktop: *Next Event* shows the next event beside the six after it, and *Council at a Glance* puts upcoming events next to the newest message and your dues
- Cathedral Knights for Apple TV (tvOS 17 or later), included with the iPhone app: a digital display for the parish hall that loops the council's slides. It shows the next council meeting, Knight and Family of the Month and of the Year with the news post's words and photo, every weekly men's group on one slide under its day, the monthly gatherings, upcoming events, each with its logo or picture from the website, a QR code to join beside the council meeting logo, and custom slides officers make. Officers can arrange each slide's text, pictures and QR code, add widgets that list one day's groups, the monthly gatherings, upcoming events or news with their pictures, and every slide fits on the screen, with smaller type when it holds a lot
- The slides come from what officers already post on [cathedralknights.church](https://cathedralknights.church): calendar events, and news posts titled like "January 2027 Knight of the Month announced" or "2026 Knight of the Year announced", with the post's photo
- On the Apple TV, each slide stays up for about 12 seconds and new slides arrive every 15 minutes. The last slides stay up if the internet drops, the screen doesn't go to sleep, left and right on the remote move between slides, and Play/Pause holds one
- Each Apple TV shows a six-digit code that changes every 30 seconds until a council officer pairs it by typing the code, and it stays paired until an officer unpairs it
- *I just paid my dues*: if your dues are behind, you can still sign in, and your card is on hold until they're paid. The Card and Dues tabs show what you owe, with *Pay Dues Online*, and if you've just paid, *I just paid my dues* gives you a working card for the council's grace period while the Financial Secretary records your payment, once for each year of dues
- Ten more iMessage stickers for council events, each with a see-through background and a white sticker border: Keep Christ in Christmas, Bed Drive, Blood Drive, Coats for Kids, COR, Eucharistic Adoration, Knights Running, Parish Ministry Fair, Spirit Festival and Vocations

### Changed
- While your dues are behind, the in-app card, the *Membership Card* widget and the card on Apple Watch and Android show that your card is on hold instead of your card

## [1.4.0] - 2026-12-19

### Added
- **iMessage sticker pack**: Open Cathedral Knights from the app drawer in any Messages conversation to send stickers.
  - Council & assembly emblems (from Assets)
  - Ministry / event logos (15 total):
    - Quarterly Knights Mass
    - The Foxhole
    - Mary's Men
    - The Breach
    - 1st Wed. Votive Mass for St. Joseph
    - Reasonable Faith
    - The Forge
    - Path to Magnanimity
    - Men's Movie Night
    - 4th Sunday of Advent Breakfast
    - Dads in Prayer
    - Knight of Wine (original + light aesthetic)
    - Caramel Rolls for Life
    - Palm Sunday Breakfast
  - Faith & council-life SF Symbol badges (Cross, Charity, Scripture, Holy Spirit, Meeting, Reminder, Announcement, Brotherhood, Well done, Unity, Patriotism, Star, Parish, Fellowship, Volunteer, Family, Rosary, Knight of Wine)

### Changed
- The council emblem, seal and app icon show the Holy Spirit as a descending dove

## [1.3.1] - 2026-12-17

### Fixed
- Links in an event’s details (Sign Up Here, website pages, and other links from the calendar) are tappable again
- Email (`mailto:`) and phone (`tel:`) links in event details open Mail and Phone
- **View on website** opens that event’s page on the council site (for example `/events/…`) instead of the generic calendar page

## [1.3.0] - 2026-12-17

### Added
- Cathedral Knights for Mac (macOS 15 or later), included with the iPhone app: the same tabs in a window with a sidebar, Add to Calendar straight into the Mac's Calendar, notifications for officers' announcements, and the council's widgets on the desktop and in Notification Center. Apple Wallet cards stay on the iPhone
- Officers tab, only for members the roster marks as council officers: the officers' dashboard, signed in with your own officer account and passkey or code, with Download CSV saving to Files

### Changed
- On iPhone, Arrange Tabs is now under More instead of in Home's Quick links (on iPad it stays in Quick links)

### Fixed
- Screens under More, such as Officers, no longer show a second navigation bar below More's

## [1.2.0] - 2026-12-14

### Added
- Catholic Resources tab: the council website's resources page, with the day's readings, Catholic news, Bishop Barron's reflections, videos and Catholic radio. Links to other sites open in Safari

### Changed
- The app talks to the council server at its new address, cathedralknights.app. Links and QR codes made for the old address still open the app

## [1.1.0] - 2026-12-13

### Added
- Home Screen widgets: Next Event (the next event, the next three, or the week), Council Message, Membership Card, which opens your card in Apple Wallet, and Council at a Glance, with upcoming events, the newest message and your dues
- The tall extra-large widget size on iOS 27, for Next Event and Council at a Glance
- Lock Screen widgets: days until the next council meeting, and the next event

## [1.0.0] - 2026-12-13

First release.

### Added
- Calendar of council events, plus the Cathedral parish's events, with filters, Add to Calendar and one-tap subscribe
- Event reminders, chosen per category or per event, optionally the evening before
- Messages: officers' announcements as push notifications, plus the website's news
- Membership card: the Council card in Apple Wallet, plus the Assembly card for 4th degree, kept up to date as dues are paid
- Dues: paid-through date and recurring payment status, with links to manage or pay online
- Blessed Michael McGivney tab, with prayers and the Father McGivney Guild
- Tap to Join: an App Clip from an NFC tag or QR code, and a Tap to Join button for online council meetings
- Arrange the tabs from Home
- iPhone and iPad

[1.6.0]: https://github.com/BisMan-Catholic/CathedralKnights/releases/tag/v1.6.0
[1.5.0]: https://github.com/BisMan-Catholic/CathedralKnights/releases/tag/v1.5.0
[1.4.0]: https://github.com/BisMan-Catholic/CathedralKnights/releases/tag/v1.4.0
[1.3.1]: https://github.com/BisMan-Catholic/CathedralKnights/releases/tag/v1.3.1
[1.3.0]: https://github.com/BisMan-Catholic/CathedralKnights/releases/tag/v1.3.0
[1.2.0]: https://github.com/BisMan-Catholic/CathedralKnights/releases/tag/v1.2.0
[1.1.0]: https://github.com/BisMan-Catholic/CathedralKnights/releases/tag/v1.1.0
[1.0.0]: https://github.com/BisMan-Catholic/CathedralKnights/releases/tag/v1.0.0
