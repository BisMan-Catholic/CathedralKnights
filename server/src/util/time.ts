/** Time helpers that work on wall-clock times in a named IANA time zone without extra deps. */

// Making an Intl.DateTimeFormat for a time zone is slow (well over a tenth of a millisecond each), and a page can
// ask for thousands of offsets, one or two for every member's dues. So each zone's formatters are made once and kept.
const formatters = new Map<string, Intl.DateTimeFormat>();

/** A formatter made once per time zone and set of options, then reused. */
export function zoneFormatter(timeZone: string, options: Intl.DateTimeFormatOptions = {}): Intl.DateTimeFormat {
  const key = `${timeZone}|${JSON.stringify(options)}`;
  let f = formatters.get(key);
  if (!f) {
    f = new Intl.DateTimeFormat("en-US", { timeZone, ...options });
    formatters.set(key, f);
  }
  return f;
}

const OFFSET_PARTS: Intl.DateTimeFormatOptions = {
  hourCycle: "h23",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
};

function offsetMinutes(utcMs: number, timeZone: string): number {
  const dtf = zoneFormatter(timeZone, OFFSET_PARTS);
  const parts = Object.fromEntries(dtf.formatToParts(new Date(utcMs)).map((p) => [p.type, p.value]));
  const asUtc = Date.UTC(
    Number(parts.year),
    Number(parts.month) - 1,
    Number(parts.day),
    Number(parts.hour),
    Number(parts.minute),
    Number(parts.second),
  );
  return Math.round((asUtc - utcMs) / 60000);
}

/** Converts a wall-clock time in `timeZone` to a UTC Date (handles DST). */
export function zonedToUtc(
  year: number,
  month: number, // 1-12
  day: number,
  hour = 0,
  minute = 0,
  second = 0,
  timeZone = "UTC",
): Date {
  const guess = Date.UTC(year, month - 1, day, hour, minute, second);
  let offset = offsetMinutes(guess, timeZone);
  let utc = guess - offset * 60000;
  // Re-check once in case the guess crossed a DST boundary.
  const offset2 = offsetMinutes(utc, timeZone);
  if (offset2 !== offset) {
    offset = offset2;
    utc = guess - offset * 60000;
  }
  return new Date(utc);
}

/** Calendar year of `date` in `timeZone`. */
export function yearIn(date: Date, timeZone: string): number {
  return Number(zoneFormatter(timeZone, { year: "numeric" }).format(date));
}

/** ISO 8601 with numeric offset in the given zone, the format Wallet expects for dates. */
export function isoWithOffset(date: Date, timeZone: string): string {
  const off = offsetMinutes(date.getTime(), timeZone);
  const local = new Date(date.getTime() + off * 60000);
  const sign = off >= 0 ? "+" : "-";
  const abs = Math.abs(off);
  const hh = String(Math.floor(abs / 60)).padStart(2, "0");
  const mm = String(abs % 60).padStart(2, "0");
  return local.toISOString().replace(/\.\d{3}Z$/, `${sign}${hh}:${mm}`);
}
