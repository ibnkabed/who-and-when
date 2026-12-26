// Random calendars and random questions, all the way to a yes or a no. A second reading of
// the calendars, which shares no code with the rules, checks what the circle decided.
import { dice, makeCircle } from "./circle.mjs";

const HOUR = 60, DAY = 1440;
const START = Date.UTC(2027, 0, 4) / 60000;
const local = (minutes) => new Date(minutes * 60000).toISOString().slice(0, 16);
const at = (text) => Date.parse(`${text}:00Z`) / 60000;
const LABELS = ["Coffee", "Doctor visit", "Plan the trip", "Move the sofa", "School run", "Study for the exam"];

/** Minute by minute, on purpose: slow, and nothing like the way the rules do it. */
const busyAt = (events, minute) => events.some((event) => event.level !== 0 && minute >= event.start && minute < event.end);
const isFree = (events, start, end) => { for (let minute = start; minute < end; minute++) if (busyAt(events, minute)) return false; return true; };

export function randomEvents(random, name) {
  return Array.from({ length: random.whole(4, 22) }, (_, i) => {
    const allDay = random.next() < 0.12;
    const start = START + random.whole(0, 13) * DAY + (allDay ? 0 : random.whole(16, 42) * 30);
    return { id: `${name}-${i}`, title: `private-${name}-${i}`, level: allDay ? random.pick([0, 0, 1, 3]) : random.pick([1, 1, 2, 3, 3]), start, end: start + (allDay ? DAY : random.whole(1, 6) * 30), ...(allDay ? { allDay } : {}) };
  });
}

function randomQuestion(random, now, people) {
  const day = Math.floor(now / DAY) * DAY + random.whole(0, 6) * DAY;
  const label = random.pick(LABELS);
  if (random.next() < 0.5) { const start = day + random.whole(16, 40) * 30; return { kind: "turn", label, start: local(start), end: local(start + random.whole(1, 4) * 30), people }; }
  const fromHour = random.whole(8, 18);
  return { kind: "meeting", label, firstDay: local(day).slice(0, 10), days: random.whole(1, 5), fromHour, toHour: Math.min(23, fromHour + random.whole(2, 5)), minutes: random.pick([30, 60, 90, 120]), people };
}

/** Every reason the outcome is wrong, in words. An empty list means it is right. */
export function faults(before, after, booked, { important, now }) {
  const found = [];
  const mine = after.filter((event) => event.ask === booked.id);
  if (mine.length !== 1) found.push("the booking is not on the calendar once");
  for (const event of after) if (event.ask !== booked.id && event.level !== 0 && event.start < booked.end && booked.start < event.end) found.push("the booking lies on top of something");
  for (const old of before) {
    const now_ = after.find((event) => event.id === old.id);
    if (!now_) { found.push("something disappeared"); continue; }
    if (now_.start === old.start && now_.end === old.end) continue;
    if (old.level < (important ? 2 : 3)) found.push("something moved that may not");
    if (old.start - now < DAY || now_.start - now < DAY) found.push("something inside 24 hours moved");
    if (now_.end - now_.start !== old.end - old.start) found.push("something changed length");
    const others = after.filter((event) => event.id !== old.id && event.level !== 0 && (!old.allDay || (event.allDay && event.level !== 3) || event.ask === booked.id));
    if (others.some((event) => event.start < now_.end && now_.start < event.end)) found.push("something moved on top of something else");
  }
  return found;
}

/** `first` gives the first person's calendar in place of an invented one. */
export async function measureBookings({ rounds = 400, seed = 7, first = null, start = START + 6 * HOUR } = {}) {
  const random = dice(seed);
  const count = { questions: 0, settled: 0, turnedDown: 0, nothingFound: 0, moved: 0, askedAgain: 0, faults: {}, titlesOut: 0 };
  const fault = (text) => { count.faults[text] = (count.faults[text] || 0) + 1; };
  for (let round = 0; round < rounds; round++) {
    const size = random.whole(2, 5);
    const calendars = Array.from({ length: size }, (_, i) => (i === 0 && first ? first : randomEvents(random, `p${i}`)));
    const circle = await makeCircle(calendars, { now: start });
    for (let turn = 0; turn < 5; turn++, circle.later(random.whole(1, 20) * HOUR)) {
      const asker = random.pick(circle.members).id;
      const everyone = circle.members.map((member) => member.id);
      let question = randomQuestion(random, circle.now, everyone);
      const before = Object.fromEntries(everyone.map((id) => [id, circle.events(id)]));
      count.questions++;
      let found = await circle.ask(asker, question);
      if (found.canAskAgain) { count.askedAgain++; question = { ...question, important: true }; found = await circle.ask(asker, question); }
      if (!found.ok) {
        count.nothingFound++;
        // Nobody should be told "no" while a plainly free time was there.
        if (question.kind === "turn") {
          const [from, to] = [at(question.start), at(question.end)];
          if (from > circle.now && everyone.some((id) => isFree(before[id], from, to))) fault("a free person was missed");
        } else for (let day = at(`${question.firstDay}T00:00`), i = 0; i < question.days; i++, day += DAY) {
          for (let from = day + question.fromHour * HOUR; from + question.minutes <= day + question.toHour * HOUR; from += 30) {
            if (from > circle.now && everyone.every((id) => isFree(before[id], from, from + question.minutes))) fault("a free time was missed");
          }
        }
        continue;
      }
      for (const option of found.options || []) for (const { id, name } of circle.members) {
        if (!option.movesSomethingFor.includes(name) && !isFree(before[id], at(option.start), at(option.end))) fault("a busy time was offered as free");
      }
      const option = question.kind === "turn" ? 1 : random.whole(1, found.options.length);
      const chosen = found.options?.[option - 1] || found;
      await circle.own(asker, "send", { askId: found.askId, option });
      let no = false;
      for (const id of everyone) for (const request of (await circle.own(id, "mine")).requests) {
        if (request.id !== found.askId) continue;
        if (!Object.is(JSON.stringify(circle.events(id)), JSON.stringify(before[id]))) fault("something changed before a yes");
        const yes = random.next() < 0.85;
        no ||= !yes;
        await circle.own(id, "reply", { id: request.id, yes });
      }
      const status = await circle.own(asker, "status", { askId: found.askId });
      const booked = { id: found.askId, start: at(chosen.start), end: at(chosen.end) };
      if (no) {
        count.turnedDown++;
        for (const id of everyone) if (JSON.stringify(circle.events(id)) !== JSON.stringify(before[id])) fault("a no still changed a calendar");
        continue;
      }
      if (status.stage !== "settled") { fault(`everyone said yes and it is ${status.stage}`); continue; }
      count.settled++;
      const taking = question.kind === "turn" ? circle.members.filter((member) => member.name === found.person).map((member) => member.id) : everyone;
      for (const id of taking) {
        const after = circle.events(id);
        if (before[id].some((old) => after.find((event) => event.id === old.id)?.start !== old.start)) count.moved++;
        for (const text of faults(before[id], after, booked, { important: question.important, now: circle.now })) fault(text);
      }
      for (const id of everyone) if (!taking.includes(id) && JSON.stringify(circle.events(id)) !== JSON.stringify(before[id])) fault("someone else's calendar changed");
    }
    const said = circle.said();
    count.titlesOut += calendars.flat().filter((event) => event.title.length > 3 && said.includes(event.title)).length;
  }
  return count;
}
