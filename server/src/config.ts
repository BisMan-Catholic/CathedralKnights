/**
 * All settings come from environment variables: Worker vars/secrets on Cloudflare,
 * or .env in Docker (see .env.example). Nothing account-specific is hard-coded.
 * Call initConfig(env) once before handling requests.
 */
export type EnvSource = Record<string, unknown>;
let source: EnvSource = {};

function env(name: string, fallback?: string): string {
  const v = source[name] as string | undefined;
  if (v !== undefined && v !== "") return v;
  if (fallback !== undefined) return fallback;
  throw new Error(`Missing required environment variable ${name}`);
}

function optional(name: string): string | undefined {
  const v = source[name] as string | undefined;
  return v === undefined || v === "" ? undefined : v;
}

/** PEM text from VAR (literal "\\n" sequences allowed). The Node entry resolves VAR_FILE first. */
function pem(name: string): string | undefined {
  return optional(name)?.replace(/\\n/g, "\n");
}

function build() {
  return {
    port: Number(env("PORT", "8787")),
    /** Public base URL of this server, e.g. https://cathedralknights.app */
    publicUrl: env("PUBLIC_URL", "http://localhost:8787").replace(/\/$/, ""),
    databasePath: env("DATABASE_PATH", "./data/cathedralknights.db"),

    council: {
      name: env("COUNCIL_NAME", "Cathedral Knights"),
      number: env("COUNCIL_NUMBER", "6540"),
      parish: env("COUNCIL_PARISH", "Cathedral of the Holy Spirit"),
      address: env("COUNCIL_ADDRESS", "519 Raymond St., Bismarck, ND 58501"),
      website: env("COUNCIL_WEBSITE", "https://cathedralknights.church"),
      /** Default assembly for 4th degree members whose roster row leaves it blank. */
      defaultAssembly: optional("DEFAULT_ASSEMBLY_NUMBER"),
      supremeKnight: env("SUPREME_KNIGHT", "Patrick E. Kelly"),
      timeZone: env("COUNCIL_TIME_ZONE", "America/Chicago"),
      latitude: optional("COUNCIL_LATITUDE") ? Number(optional("COUNCIL_LATITUDE")) : undefined,
      longitude: optional("COUNCIL_LONGITUDE") ? Number(optional("COUNCIL_LONGITUDE")) : undefined,
    },

    feeds: {
      calendar: env("CALENDAR_ICS_URL", "https://cathedralknights.church/icalendar1.ics"),
      /** The Cathedral parish's calendar, shown in the app as "Parish Events". Set to "off" to turn off. */
      parishCalendar: env("PARISH_CALENDAR_ICS_URL", "https://cathedralparish.com/icalendar1.ics"),
      news: env("NEWS_RSS_URL", "https://cathedralknights.church/newsRSS?page=1"),
      cacheSeconds: Number(env("FEED_CACHE_SECONDS", "600")),
    },

    /** The Apple TV display (/api/display). */
    display: {
      /** Ends the loop with a "Calling all Cathedral Men!" slide whose QR code opens /join. Set to "off" to leave it out. */
      joinSlide: env("DISPLAY_JOIN_SLIDE", "on") !== "off",
      /** How long each slide stays up, and how often the TV asks for new slides. */
      slideSeconds: Number(env("DISPLAY_SLIDE_SECONDS", "12")),
      refreshSeconds: Number(env("DISPLAY_REFRESH_SECONDS", "900")),
    },

    dues: {
      /**
       * Days after Dec 31 of the paid-through year that a card is still treated as valid.
       * 0 means a 2026 card expires at the end of Dec 31, 2026. The dashboard's Settings tab overrides it.
       */
      graceDays: Number(env("DUES_GRACE_DAYS", "0")),
    },

    wallet: {
      teamIdentifier: optional("APPLE_TEAM_ID"),
      passTypeIdentifier: optional("PASS_TYPE_IDENTIFIER"),
      /** Pass Type ID certificate + private key (PEM) and Apple WWDR G4 intermediate (PEM). */
      signerCert: pem("PASS_SIGNER_CERT"),
      signerKey: pem("PASS_SIGNER_KEY"),
      signerKeyPassphrase: optional("PASS_SIGNER_KEY_PASSPHRASE"),
      wwdrCert: pem("APPLE_WWDR_CERT"),
      /** Put a QR code on the card that officers can scan to check it is current. */
      includeVerificationBarcode: env("PASS_VERIFY_BARCODE", "true") === "true",
    },

    apns: {
      /** Token-based auth for app notifications (.p8 key). */
      keyId: optional("APNS_KEY_ID"),
      key: pem("APNS_KEY"),
      bundleId: optional("APP_BUNDLE_ID"),
      production: env("APNS_PRODUCTION", "false") === "true",
    },

    fcm: {
      /**
       * Firebase service account key (the whole JSON file) for Android notifications.
       * Needs the Firebase Cloud Messaging API Admin role; the project comes from its project_id.
       */
      serviceAccount: optional("FCM_SERVICE_ACCOUNT"),
    },

    googleWallet: {
      /** Issuer ID from the Google Pay & Wallet Console, for Google Wallet cards on Android. */
      issuerId: optional("GOOGLE_WALLET_ISSUER_ID"),
      /**
       * Service account key (the whole JSON file) added as a user of that issuer.
       * It signs "Add to Google Wallet" links and updates cards already saved.
       */
      serviceAccount: optional("GOOGLE_WALLET_SERVICE_ACCOUNT"),
    },

    app: {
      bundleId: optional("APP_BUNDLE_ID"),
      clipBundleId: optional("APP_CLIP_BUNDLE_ID"),
      appStoreId: optional("APP_STORE_ID"),
    },

    android: {
      /** The Android app's package name, for app links (assetlinks.json). */
      packageName: env("ANDROID_PACKAGE", "com.bismancatholic.cathedralknights"),
      /** SHA-256 fingerprints of the app's signing certificates (Play app signing key), comma-separated. */
      certFingerprints: (optional("ANDROID_CERT_SHA256") ?? "").split(",").map((s) => s.trim()).filter(Boolean),
    },

    admin: {
      /** Officers sign in to /admin with this user name and password (a sign-in page, then a session cookie). */
      user: env("ADMIN_USER", "officer"),
      password: optional("ADMIN_PASSWORD"),
      /** Token the GitHub Action uses to push members/roster.csv. */
      rosterSyncToken: optional("ROSTER_SYNC_TOKEN"),
    },

    /** Optional JSON webhook called when a prospect submits Tap to Join (e.g. Zapier, Make, n8n, HA). */
    joinWebhookUrl: optional("JOIN_WEBHOOK_URL"),

    links: {
      dues: env("LINK_DUES", "https://cathedralknights.church/dues"),
      /** Where members who pay dues automatically change or cancel it (the council site's sign-in page for payments). */
      managePayments: env("LINK_MANAGE_PAYMENTS", "https://cathedralknights.church/payments"),
      donate: env("LINK_DONATE", "https://cathedralknights.church/donate"),
      prayerRequests: env("LINK_PRAYER", "https://cathedralknights.church/prayer-requests"),
      contact: env("LINK_CONTACT", "https://cathedralknights.church/contact-us"),
      groups: env("LINK_GROUPS", "https://cathedralknights.church/groups"),
      insurance: env("LINK_INSURANCE", "https://cathedralknights.church/insurance"),
      volunteer: env("LINK_VOLUNTEER", "https://cathedralknights.church/volunteer"),
      /** The Catholic Resources page the app's Resources tab shows. */
      resources: env("LINK_RESOURCES", "https://cathedralknights.church/resources"),
      join: env("LINK_JOIN", "https://cathedralknights.church/join"),
      /** Where Tap to Join sends men who are new to the Knights, and Knights transferring in. */
      joinNew: env("LINK_JOIN_NEW", "https://cathedralknights.church/new"),
      joinTransfer: env("LINK_JOIN_TRANSFER", "https://cathedralknights.church/transfer"),
    },
  };
}

export type Config = ReturnType<typeof build>;
export let config: Config;

export function initConfig(env: EnvSource): Config {
  source = env;
  config = build();
  return config;
}

export function walletConfigured(): boolean {
  const w = config.wallet;
  return Boolean(w.teamIdentifier && w.passTypeIdentifier && w.signerCert && w.signerKey && w.wwdrCert);
}
