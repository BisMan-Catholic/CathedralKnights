/**
 * The favicon and the icons a phone or browser uses when an officer adds the dashboard to the Home Screen or installs
 * it as a web app. Bundled from assets/web by `npm run assets`.
 */
import { Hono } from "hono";
import { WEB_ASSETS } from "../web-assets.generated.js";

const TYPES: Record<string, string> = { png: "image/png", ico: "image/x-icon", svg: "image/svg+xml" };

/** The tags every page puts in its head so browsers find the icons. */
export const ICON_TAGS =
  '<link rel="icon" href="/favicon.ico" sizes="48x48"><link rel="icon" href="/favicon.svg" type="image/svg+xml">' +
  '<link rel="apple-touch-icon" href="/apple-touch-icon.png"><meta name="theme-color" content="#0B2A55">';

/** What the dashboard is called and opens to once saved as a web app. */
export const MANIFEST = {
  name: "Cathedral Knights Officers",
  short_name: "Officers",
  start_url: "/admin",
  scope: "/admin",
  display: "standalone",
  theme_color: "#0B2A55",
  background_color: "#0B2A55",
  icons: [
    { src: "/icon-192.png", sizes: "192x192", type: "image/png" },
    { src: "/icon-512.png", sizes: "512x512", type: "image/png" },
  ],
};

export function iconRoutes() {
  const r = new Hono();
  for (const [name, b64] of Object.entries(WEB_ASSETS)) {
    const body = Uint8Array.from(Buffer.from(b64, "base64"));
    const type = TYPES[name.split(".").pop()!];
    r.get(`/${name}`, (c) => c.body(body as unknown as ArrayBuffer, 200, { "content-type": type, "cache-control": "public, max-age=86400" }));
  }
  r.get("/manifest.webmanifest", (c) => c.body(JSON.stringify(MANIFEST), 200, { "content-type": "application/manifest+json", "cache-control": "public, max-age=86400" }));
  return r;
}
