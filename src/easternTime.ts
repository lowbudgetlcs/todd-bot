/** LBLCS runs on New York wall-clock time. Dennys only takes and returns UTC. */
const ZONE = 'America/New_York';

const partsFormat = new Intl.DateTimeFormat('en-US', {
  timeZone: ZONE,
  hourCycle: 'h23',
  year: 'numeric',
  month: 'numeric',
  day: 'numeric',
  hour: 'numeric',
  minute: 'numeric',
  second: 'numeric',
});

const dayFormat = new Intl.DateTimeFormat('en-US', {
  timeZone: ZONE,
  weekday: 'long',
  month: 'long',
  day: 'numeric',
});

const shortFormat = new Intl.DateTimeFormat('en-US', {
  timeZone: ZONE,
  weekday: 'short',
  month: 'short',
  day: 'numeric',
  hour: 'numeric',
  minute: '2-digit',
});

function easternParts(at: Date) {
  const parts = Object.fromEntries(
    partsFormat.formatToParts(at).map(({ type, value }) => [type, Number(value)]),
  );
  return parts as Record<'year' | 'month' | 'day' | 'hour' | 'minute' | 'second', number>;
}

/** How far New York is from UTC at this instant: -4h in summer, -5h in winter. */
function offsetMs(at: number): number {
  const p = easternParts(new Date(at));
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - at;
}

/** Out-of-range days roll over, as in `Date.UTC`. */
function easternToUtc(year: number, month: number, day: number, hour = 0, minute = 0): Date {
  const wall = Date.UTC(year, month - 1, day, hour, minute);
  // The first offset can be from the wrong side of a clock change; the second is not.
  return new Date(wall - offsetMs(wall - offsetMs(wall)));
}

/** "Tuesday, October 13", in New York. */
export const easternDay = (at: Date): string => dayFormat.format(at);

/** "Tue, Oct 13, 8:00 PM ET", for places Discord does not render `<t:…>`, like dropdowns. */
export const easternShort = (at: Date): string => `${shortFormat.format(at)} ET`;

/** Discord's timestamp markup. Each viewer sees their own local time. */
export const discordTime = (at: Date, style: 'F' | 't' = 'F'): string =>
  `<t:${Math.floor(at.getTime() / 1000)}:${style}>`;

/** Wednesday 00:00 to the next Wednesday 00:00, New York time, `offset` weeks from now. */
export function lblcsWeek(offset = 0, now = new Date()): { from: Date; to: Date } {
  const { year, month, day } = easternParts(now);
  const sinceWednesday = (new Date(Date.UTC(year, month - 1, day)).getUTCDay() + 4) % 7;
  const start = day - sinceWednesday + offset * 7;
  return { from: easternToUtc(year, month, start), to: easternToUtc(year, month, start + 7) };
}

const HALF_YEAR_MS = 183 * 24 * 60 * 60 * 1000;

/**
 * Reads what a captain typed as New York wall-clock time. Returns a message for
 * the captain instead when it is unreadable or already past.
 *
 * AM/PM is required: "8:00" alone would be a guess.
 */
export function parseEasternInput(date: string, time: string, now = new Date()): Date | string {
  const d = /^(\d{1,2})\/(\d{1,2})(?:\/(\d{4}|\d{2}))?$/.exec(date.trim());
  // A typed "EST" is accepted and ignored: captains write it all year round.
  const t = /^(\d{1,2})(?::(\d{2}))?\s*([ap])\.?m\.?(?:\s*e[sd]?t)?$/i.exec(time.trim());
  if (!d) return `I can't read the date **${date}**. Use month/day, like \`10/13\`.`;
  if (!t) return `I can't read the time **${time}**. Include AM or PM, like \`8:00 PM\`.`;

  const [month, day] = [Number(d[1]), Number(d[2])];
  const [hour12, minute] = [Number(t[1]), Number(t[2] ?? 0)];
  if (hour12 < 1 || hour12 > 12 || minute > 59) return `**${time}** is not a real time.`;
  const hour = (hour12 % 12) + (t[3].toLowerCase() === 'p' ? 12 : 0);

  let year = d[3] ? Number(d[3].padStart(4, '20')) : easternParts(now).year;
  // No year typed: 1/5 in December means next month, but yesterday is a mistake.
  if (!d[3] && now.getTime() - easternToUtc(year, month, day).getTime() > HALF_YEAR_MS) year++;

  const real = new Date(Date.UTC(year, month - 1, day));
  if (real.getUTCMonth() !== month - 1 || real.getUTCDate() !== day) {
    return `**${date}** is not a real date.`;
  }
  const at = easternToUtc(year, month, day, hour, minute);
  return at > now ? at : `${discordTime(at)} is in the past.`;
}
