// Reads people's own calendars: a private link from Google, iCloud or Outlook, or an .ics
// file from any calendar app. Reading only: these links cannot change the calendar.
import ICAL from "./vendor/ical.min.js";

const DAY = 24 * 60;
const MAX_BYTES = 3_000_000;
const MAX_EVENTS = 3000;
const MAX_STEPS = 20_000;

/** The only addresses a server here will ever fetch, so a link cannot aim it elsewhere. */
const PROVIDERS = [
  { id: "google", name: "Google Calendar", fits: (url) => url.hostname === "calendar.google.com" && url.pathname.startsWith("/calendar/ical/") },
  { id: "icloud", name: "iCloud Calendar", fits: (url) => /^p\d+-(caldav|calendars|calendarws)\.icloud\.com$/.test(url.hostname) && url.pathname.startsWith("/published/") },
  { id: "outlook", name: "Outlook", fits: (url) => ["outlook.live.com", "outlook.office365.com", "outlook.office.com"].includes(url.hostname) && url.pathname.startsWith("/owa/calendar/") },
];

/** {provider, name, url} for a calendar link, or null when it is not one. */
export function readLink(value) {
  let url;
  try { url = new URL(String(value).trim().replace(/^webcals?:/i, "https:")); } catch { return null; }
  if (url.protocol !== "https:" || url.port || url.username || url.password) return null;
  const provider = PROVIDERS.find((item) => item.fits(url));
  return provider ? { provider: provider.id, name: provider.name, url: url.href } : null;
}

export async function fetchCalendar(link, fetcher = fetch) {
  let address = link;
  for (let hop = 0; hop < 4; hop++) {
    const response = await fetcher(address, { redirect: "manual", signal: AbortSignal.timeout(8000), headers: { Accept: "text/calendar" } });
    if (response.status >= 300 && response.status < 400) {
      address = readLink(new URL(response.headers.get("Location") || "", address).href)?.url;
      if (!address) throw new Error("The calendar link leads somewhere else.");
      continue;
    }
    if (!response.ok) throw new Error(`The calendar answered ${response.status}.`);
    const parts = [];
    let size = 0;
    for await (const part of response.body) {
      size += part.length;
      if (size > MAX_BYTES) throw new Error("That calendar is too large.");
      parts.push(part);
    }
    return new Blob(parts).text();
  }
  throw new Error("The calendar link keeps moving.");
}

// --- Time zones ------------------------------------------------------------------

const formats = new Map();
function wallClock(zone, unixMinutes) {
  if (!formats.has(zone)) formats.set(zone, new Intl.DateTimeFormat("en-US", { timeZone: zone, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric" }));
  const part = Object.fromEntries(formats.get(zone).formatToParts(unixMinutes * 60000).map(({ type, value }) => [type, Number(value)]));
  return Date.UTC(part.year, part.month - 1, part.day, part.hour, part.minute) / 60000;
}
const known = (zone) => { try { wallClock(zone, 0); return true; } catch { return false; } };

/** Real time to the circle's own clock, and back. */
export const toCircle = (unixMinutes, zone) => wallClock(zone, unixMinutes);
export function fromCircle(minutes, zone) {
  let guess = minutes;
  for (let i = 0; i < 3; i++) guess += minutes - wallClock(zone, guess);
  return guess;
}

function toMinutes(time, property, zone) {
  const wall = Date.UTC(time.year, time.month - 1, time.day, time.hour, time.minute) / 60000;
  if (time.isDate) return wall;
  const tzid = property?.getParameter("tzid");
  if (time.zone === ICAL.Timezone.utcTimezone) return toCircle(wall, zone);
  if (tzid && known(tzid)) return toCircle(fromCircle(wall, tzid), zone);
  // A zone only this file defines, or a time with no zone: that is the reader's own clock.
  return tzid && time.zone !== ICAL.Timezone.localTimezone ? toCircle(Math.floor(time.toUnixTime() / 60), zone) : wall;
}

// --- Reading ------------------------------------------------------------------------

/**
 * The events of an .ics text that touch the window [from, to), on the circle's clock.
 * Each is {id, uid, title, start, end, allDay}. `id` names one occurrence, `uid` the series.
 */
export function readCalendar(ics, zone, from, to) {
  let calendar;
  try { calendar = new ICAL.Component(ICAL.parse(ics)); } catch { throw new Error("That is not a calendar file."); }
  if (Array.isArray(calendar) || calendar.name !== "vcalendar") throw new Error("That is not a calendar file.");
  for (const item of calendar.getAllSubcomponents("vtimezone")) ICAL.TimezoneService.register(item);
  const groups = new Map();
  for (const item of calendar.getAllSubcomponents("vevent")) {
    const uid = String(item.getFirstPropertyValue("uid") || crypto.randomUUID());
    if (!groups.has(uid)) groups.set(uid, { changed: [] });
    if (item.hasProperty("recurrence-id")) groups.get(uid).changed.push(item); else groups.get(uid).master = item;
  }
  const events = [];
  const add = (uid, id, item, startTime, endTime) => {
    const property = item.getFirstProperty("dtstart");
    const cancelled = String(item.getFirstPropertyValue("status") || "").toUpperCase() === "CANCELLED";
    const open = String(item.getFirstPropertyValue("transp") || "").toUpperCase();
    if (!property || cancelled || (open === "TRANSPARENT" && !startTime.isDate)) return;
    const start = toMinutes(startTime, property, zone);
    const end = Math.max(start + 1, toMinutes(endTime, item.getFirstProperty("dtend") || property, zone));
    if (start >= to || end <= from) return;
    if (events.length >= MAX_EVENTS) throw new Error("That calendar has too many events.");
    events.push({ id, uid, title: String(item.getFirstPropertyValue("summary") || "Busy").slice(0, 120), start, end, ...(startTime.isDate ? { allDay: true, blocks: open === "OPAQUE" } : {}) });
  };
  for (const [uid, { master, changed }] of groups) {
    const event = master && new ICAL.Event(master, { exceptions: changed, strictExceptions: false });
    if (!event?.isRecurring()) {
      if (event) add(uid, uid, master, event.startDate, event.endDate);
      if (!master) for (const item of changed) { const one = new ICAL.Event(item); add(uid, `${uid}|${item.getFirstPropertyValue("recurrence-id")}`, item, one.startDate, one.endDate); }
      continue;
    }
    const series = event.iterator();
    for (let step = 0, next; step < MAX_STEPS && (next = series.next()); step++) {
      if (toMinutes(next, master.getFirstProperty("dtstart"), zone) >= to + 7 * DAY) break;
      const one = event.getOccurrenceDetails(next);
      add(uid, `${uid}|${next}`, one.item.component, one.startDate, one.endDate);
    }
  }
  return events.sort((a, b) => a.start - b.start);
}

// --- Writing ----------------------------------------------------------------------------

const stamp = (minutes, zone) => new Date(fromCircle(minutes, zone) * 60000).toISOString().replace(/[-:]|\.\d+/g, "");
const escape = (value) => value.replace(/[\\;,]/g, "\\$&").replace(/\n/g, "\\n");

/** One event as an .ics file: iPhone, Android and computer calendars all open these. */
export const toIcs = (event, zone) => ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Who & When//EN", "BEGIN:VEVENT", `UID:${event.id}@who-and-when`, `DTSTAMP:${stamp(event.start, zone)}`,
  `DTSTART:${stamp(event.start, zone)}`, `DTEND:${stamp(event.end, zone)}`, `SUMMARY:${escape(event.title)}`, "END:VEVENT", "END:VCALENDAR", ""].join("\r\n");

/** A link that opens Google Calendar with the event filled in; the person saves it there. */
export const toGoogle = (event, zone) => `https://calendar.google.com/calendar/render?${new URLSearchParams({ action: "TEMPLATE", text: event.title, dates: `${stamp(event.start, zone)}/${stamp(event.end, zone)}` })}`;
