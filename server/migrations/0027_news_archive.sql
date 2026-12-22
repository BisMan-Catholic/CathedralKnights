-- The news archive: every news post the server has read from the council website, kept for a year, so the app's News
-- tab reaches a year although the website's feed holds only the newest 20 posts. Keep in sync with SCHEMA in src/db.ts.
CREATE TABLE IF NOT EXISTS news_archive (
  id          TEXT PRIMARY KEY,
  title       TEXT NOT NULL,
  link        TEXT NOT NULL,
  published   TEXT NOT NULL,
  image_url   TEXT,
  summary     TEXT NOT NULL DEFAULT '',
  updated_at  INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS news_archive_published ON news_archive (published);

-- The posts from the year before the feed's oldest (March 19, 2026), from the website's own news pages. The summary
-- fills in if the server later reads them from the website.
INSERT OR IGNORE INTO news_archive (id, title, link, published, image_url, summary, updated_at) VALUES
  ('https://cathedralknights.church/news/march-2026-knight-of-the-month-announced', 'March 2026 Knight of the Month announced',
   'https://cathedralknights.church/news/march-2026-knight-of-the-month-announced', '2026-02-19T06:00:00.000Z',
   'https://files.ecatholic.com/29526/pictures-news-thumb/2026/12/56bc1b80-111d-ef11-86d2-000d3a54a80a.png?t=1797889685000', '', 0),
  ('https://cathedralknights.church/news/march-2026-family-of-the-month-announced', 'March 2026 Family of the Month announced',
   'https://cathedralknights.church/news/march-2026-family-of-the-month-announced', '2026-02-19T06:00:00.000Z',
   'https://files.ecatholic.com/29526/pictures-news-thumb/2026/12/fdf651e4-bb71-ec11-94f6-000d3a12a93a.png?t=1797891027000', '', 0),
  ('https://cathedralknights.church/news/february-2026-knight-of-the-month-announced', 'February 2026 Knight of the Month announced',
   'https://cathedralknights.church/news/february-2026-knight-of-the-month-announced', '2026-01-15T06:00:00.000Z',
   'https://files.ecatholic.com/29526/pictures-news-thumb/2026/12/20250829_184725_924E7C.jpeg?t=1797889758000', '', 0),
  ('https://cathedralknights.church/news/february-2026-family-of-the-month-announced', 'February 2026 Family of the Month announced',
   'https://cathedralknights.church/news/february-2026-family-of-the-month-announced', '2026-01-15T06:00:00.000Z',
   'https://files.ecatholic.com/29526/pictures-news-thumb/2026/12/4252b8b7-545d-ec11-94f6-000d3a12a829.png?t=1797891238000', '', 0);

-- The last-loaded list kept before the archive existed.
DELETE FROM dashboard_settings WHERE key = 'news_last_good';
