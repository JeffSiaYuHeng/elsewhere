// Tiny 5-field cron parser (minute hour day-of-month month day-of-week).
// Supported per field: "*", "*/n", "a", "a-b", "a-b/n", comma lists.
// Day-of-week: 0-7 (0 and 7 are Sunday). No seconds, no @macros.

const FIELD_BOUNDS = [
  [0, 59],
  [0, 23],
  [1, 31],
  [1, 12],
  [0, 7],
];

function parseField(raw, min, max) {
  const out = new Set();
  const text = String(raw || '').trim();
  if (!text) throw new Error('empty cron field');
  for (const part of text.split(',')) {
    if (!part) throw new Error(`invalid cron segment: ${text}`);
    let range = part;
    let step = 1;
    const slash = part.indexOf('/');
    if (slash !== -1) {
      range = part.slice(0, slash);
      step = Number(part.slice(slash + 1));
      if (!Number.isInteger(step) || step <= 0) throw new Error(`invalid step: ${part}`);
    }
    let lo;
    let hi;
    if (range === '*') {
      lo = min;
      hi = max;
    } else {
      const dash = range.indexOf('-');
      if (dash === -1) {
        lo = Number(range);
        hi = lo;
        if (!Number.isInteger(lo)) throw new Error(`invalid value: ${part}`);
      } else {
        lo = Number(range.slice(0, dash));
        hi = Number(range.slice(dash + 1));
        if (!Number.isInteger(lo) || !Number.isInteger(hi)) throw new Error(`invalid range: ${part}`);
      }
    }
    if (lo < min || hi > max || lo > hi) throw new Error(`value out of range: ${part}`);
    for (let v = lo; v <= hi; v += step) out.add(v);
  }
  if (out.size === 0) throw new Error(`no values in field: ${text}`);
  return out;
}

export function parseCron(expr) {
  const fields = String(expr || '').trim().split(/\s+/);
  if (fields.length !== 5) throw new Error('cron expression must have 5 fields');
  const sets = fields.map((f, i) => parseField(f, FIELD_BOUNDS[i][0], FIELD_BOUNDS[i][1]));
  const dow = new Set(sets[4]);
  if (dow.has(7)) dow.add(0);
  return {
    minutes: sets[0],
    hours: sets[1],
    dom: sets[2],
    months: sets[3],
    dow,
    domStar: fields[2] === '*',
    dowStar: fields[4] === '*',
  };
}

function zonedParts(date, timeZone) {
  try {
    const fmt = new Intl.DateTimeFormat('en-US', {
      timeZone: timeZone || undefined,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
      weekday: 'short',
    });
    const parts = {};
    for (const p of fmt.formatToParts(date)) parts[p.type] = p.value;
    const weekdayMap = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
    let hour = Number(parts.hour);
    // "24" appears at midnight in some ICU versions
    if (hour === 24) hour = 0;
    return {
      year: Number(parts.year),
      month: Number(parts.month),
      day: Number(parts.day),
      hour,
      minute: Number(parts.minute),
      second: Number(parts.second),
      dow: weekdayMap[parts.weekday] ?? 0,
    };
  } catch {
    return {
      year: date.getFullYear(),
      month: date.getMonth() + 1,
      day: date.getDate(),
      hour: date.getHours(),
      minute: date.getMinutes(),
      second: date.getSeconds(),
      dow: date.getDay(),
    };
  }
}

function zonedTimeToUtc(y, mo, d, h, mi, timeZone) {
  if (!timeZone) {
    return new Date(y, mo - 1, d, h, mi, 0, 0);
  }
  // Two-pass offset resolution handles DST transitions closely enough for a 30s scheduler.
  let guess = Date.UTC(y, mo - 1, d, h, mi, 0, 0);
  for (let i = 0; i < 2; i++) {
    const p = zonedParts(new Date(guess), timeZone);
    const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
    const offset = asUtc - guess;
    guess = Date.UTC(y, mo - 1, d, h, mi, 0, 0) - offset;
  }
  return new Date(guess);
}

function dayMatches(parsed, p) {
  if (!parsed.months.has(p.month)) return false;
  const domOk = parsed.dom.has(p.day);
  const dowOk = parsed.dow.has(p.dow);
  // Standard cron: when both DOM and DOW are restricted, either may match.
  if (parsed.domStar && parsed.dowStar) return true;
  if (parsed.domStar) return dowOk;
  if (parsed.dowStar) return domOk;
  return domOk || dowOk;
}

export function cronMatches(parsed, date, timeZone) {
  const p = zonedParts(date, timeZone);
  return dayMatches(parsed, p) && parsed.hours.has(p.hour) && parsed.minutes.has(p.minute);
}

// Returns the next matching instant strictly after `from`, or null within 400 days.
export function nextRun(parsed, from, timeZone) {
  const hours = [...parsed.hours].sort((a, b) => a - b);
  const minutes = [...parsed.minutes].sort((a, b) => a - b);
  const start = new Date(from.getTime() + 60_000 - (from.getSeconds() * 1000 + from.getMilliseconds()));
  const cursor = new Date(start.getTime());
  for (let dayOffset = 0; dayOffset < 400; dayOffset++) {
    const p = zonedParts(cursor, timeZone);
    if (dayMatches(parsed, p)) {
      for (const h of hours) {
        for (const mi of minutes) {
          const candidate = zonedTimeToUtc(p.year, p.month, p.day, h, mi, timeZone);
          if (candidate.getTime() > from.getTime()) return candidate;
        }
      }
    }
    // Advance to the next local day at 00:00.
    const nextLocal = zonedTimeToUtc(p.year, p.month, p.day + 1, 0, 0, timeZone);
    cursor.setTime(nextLocal.getTime() + 1000);
  }
  return null;
}

export function minuteKey(date, timeZone) {
  const p = zonedParts(date, timeZone);
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`;
}
