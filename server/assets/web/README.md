# Web icons

The favicon and the icons a phone or browser uses when an officer adds the dashboard to the Home Screen or installs
it as a web app, served by `src/routes/icons.ts`.

- `apple-touch-icon.png` (180), `icon-192.png`, `icon-512.png`: the app icon
  (`ios/CathedralKnights/Resources/Assets.xcassets/AppIcon.appiconset/AppIcon.png`), resized. iPhone rounds the corners.
- `favicon.ico` (16, 32, 48) with rounded corners, and `favicon.svg`, a copy of `branding/icon-rounded.svg`.
- `logo.svg`: the council shield shown in the officer dashboard's header, a copy of `branding/shield-no-ribbon.svg`.

After changing any of them, run `npm run assets` to bundle them into `src/web-assets.generated.ts`.
