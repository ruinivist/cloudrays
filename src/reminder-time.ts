/*
 * Daily local time -> next absolute instant for an Agents SDK one-shot job
 *
 *   today or tomorrow -> sample both UTC offsets -> exact? earliest match
 *                                                -> gap? first valid minute
 *
 * Compare local calendar fields on a UTC-shaped timeline. Advancing that
 * calendar by one day keeps the requested hour across 23- and 25-hour days.
 * Resolve the first occurrence before checking whether it is still ahead:
 * a repeated hour must never schedule a second check on the same date.
 */

const minute = 60_000;
const day = 1440 * minute;

/** Read a local clock without relying on the Worker's host zone or date-string parsing. */
function clock(timeZone: string) {
  const format = new Intl.DateTimeFormat("en-US", {
    timeZone, year: "numeric", month: "numeric", day: "numeric",
    hour: "numeric", minute: "numeric", hourCycle: "h23",
  });
  return (at: number) => {
    const parts = Object.fromEntries(format.formatToParts(at).map(part => [part.type, Number(part.value)]));
    return Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute);
  };
}

/** Use the owner's calendar date for both the durable receipt and Discord nonce. */
export function reminderDay(timeZone: string, at: number) {
  return new Date(clock(timeZone)(at)).toISOString().slice(0, 10);
}

/** Resolve an HH:mm time in a named IANA zone, strictly after the supplied instant. */
export function nextReminder(time: string, timeZone: string, after: number) {
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(time) || !/^[A-Za-z][A-Za-z0-9_+/-]{0,63}$/.test(timeZone)) {
    throw new RangeError("Invalid reminder time or zone");
  }
  const local = clock(timeZone);
  const [hour, minutes] = time.split(":").map(Number);
  const today = Math.floor(local(after) / day) * day;
  for (const date of [today, today + day]) {
    const target = date + (hour * 60 + minutes) * minute;
    // Both samples lie outside the possible UTC offsets for this local time.
    const before = target - day;
    const beyond = target + day;
    const a = target + before - local(before);
    const b = target + beyond - local(beyond);
    let low = Math.min(a, b);
    let high = Math.max(a, b);
    if (local(low) === target) high = low;
    else if (local(high) !== target) {
      // A forward jump skipped the requested minute. Find the transition itself.
      while (high - low > minute) {
        const mid = low + Math.floor((high - low) / (2 * minute)) * minute;
        if (local(mid) < target) low = mid;
        else high = mid;
      }
    }
    if (high > after) return high;
  }
  throw new RangeError("Could not resolve next reminder");
}
