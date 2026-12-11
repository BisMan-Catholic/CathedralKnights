/** Time helpers that work on wall-clock times in a named IANA time zone without extra deps. */

function offsetMinutes(utcMs: number, timeZone: string): number {
  const dtf = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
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
  return Number(new Intl.DateTimeFormat("en-US", { timeZone, year: "numeric" }).format(date));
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
