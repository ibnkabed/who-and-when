import test from "node:test";
import assert from "node:assert/strict";
import { fetchCalendar, fromCircle, readCalendar, readLink, toCircle, toGoogle, toIcs } from "../core/calendars.js";
import { toLocal, toMinutes as at } from "../core/rules.js";

const ZONE = "America/New_York";
const file = (...events) => ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:test", ...events.flatMap((lines) => ["BEGIN:VEVENT", ...lines, "END:VEVENT"]), "END:VCALENDAR"].join("\r\n");
const read = (...events) => readCalendar(file(...events), ZONE, at("2027-01-01T00:00"), at("2027-04-01T00:00"));
const times = (events) => events.map((event) => toLocal(event.start));

test("UTC, named zones and floating times all land on the circle's clock", () => {
  assert.deepEqual(times(read(
    ["UID:a", "SUMMARY:Utc", "DTSTART:20270107T200000Z", "DTEND:20270107T210000Z"],
    ["UID:b", "SUMMARY:London", "DTSTART;TZID=Europe/London:20270107T160000", "DTEND;TZID=Europe/London:20270107T170000"],
    ["UID:c", "SUMMARY:Floating", "DTSTART:20270107T180000", "DURATION:PT45M"],
  )), ["2027-01-07T11:00", "2027-01-07T15:00", "2027-01-07T18:00"]);
});

test("a weekly event keeps its hour across daylight saving, with its exceptions", () => {
  const events = read(
    ["UID:w", "SUMMARY:Class", "DTSTART;TZID=America/New_York:20270307T090000", "DTEND;TZID=America/New_York:20270307T100000", "RRULE:FREQ=WEEKLY;COUNT=4", "EXDATE;TZID=America/New_York:20270321T090000"],
    ["UID:w", "SUMMARY:Class, later", "RECURRENCE-ID;TZID=America/New_York:20270328T090000", "DTSTART;TZID=America/New_York:20270328T110000", "DTEND;TZID=America/New_York:20270328T120000"],
  );
  assert.deepEqual(times(events), ["2027-03-07T09:00", "2027-03-14T09:00", "2027-03-28T11:00"]);
  assert.equal(new Set(events.map((event) => event.id)).size, 3);
  assert.equal(new Set(events.map((event) => event.uid)).size, 1);
});

test("cancelled and see-through events do not count, all-day ones are marked", () => {
  const events = read(
    ["UID:a", "STATUS:CANCELLED", "DTSTART:20270107T200000Z", "DTEND:20270107T210000Z"],
    ["UID:b", "TRANSP:TRANSPARENT", "DTSTART:20270107T200000Z", "DTEND:20270107T210000Z"],
    ["UID:c", "SUMMARY:Birthday", "DTSTART;VALUE=DATE:20270108", "DTEND;VALUE=DATE:20270109"],
  );
  assert.deepEqual(events.map((event) => [event.title, event.allDay, event.end - event.start]), [["Birthday", true, 1440]]);
});

test("an old daily event is read without stopping early", () => {
  const events = read(["UID:d", "SUMMARY:Pills", "DTSTART:20100101T130000Z", "DTEND:20100101T131500Z", "RRULE:FREQ=DAILY"]);
  assert.ok(events.length >= 89);
});

test("only real calendar links are fetched, redirects included", async () => {
  assert.equal(readLink("https://calendar.google.com/calendar/ical/x%40gmail.com/private-1/basic.ics").provider, "google");
  assert.equal(readLink("webcal://p12-caldav.icloud.com/published/2/abc").url, "https://p12-caldav.icloud.com/published/2/abc");
  for (const bad of ["http://calendar.google.com/calendar/ical/x", "https://127.0.0.1/published/2/a", "https://calendar.google.com.evil.example/calendar/ical/x", "https://evil.example/?https://calendar.google.com/calendar/ical/", "https://calendar.google.com/calendar/u/0/r", "file:///etc/passwd", ""]) assert.equal(readLink(bad), null, bad);
  const away = async () => new Response(null, { status: 302, headers: { Location: "http://169.254.169.254/" } });
  await assert.rejects(fetchCalendar("https://calendar.google.com/calendar/ical/x", away), /somewhere else/);
  assert.throws(() => readCalendar("<html>sign in</html>", ZONE, 0, 1), /not a calendar/);
});

test("what we write comes back the same", () => {
  const event = { id: "e1", title: "Doctor; Grandpa, Joe", start: at("2027-01-07T15:00"), end: at("2027-01-07T17:00") };
  const [again] = readCalendar(toIcs(event, ZONE), ZONE, 0, at("2030-01-01T00:00"));
  assert.deepEqual([again.title, again.start, again.end], [event.title, event.start, event.end]);
  assert.match(toGoogle(event, ZONE), /20270107T200000Z%2F20270107T220000Z/);
  assert.equal(toCircle(fromCircle(event.start, ZONE), ZONE), event.start);
});
