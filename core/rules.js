// The rules of Who & When, as plain functions. No network, no storage, no model.
//
// Times are minutes since the epoch, read in the circle's one time zone. An event is
// {id, title, start, end, level}. Its title never leaves the server that holds it.

/** OPEN events, such as a birthday, are shown but never in the way. */
export const LEVEL = { OPEN: 0, FIXED: 1, IMPORTANT: 2, FLEXIBLE: 3 };
export const DAY = 24 * 60;

/** Nothing that starts within this many minutes may be moved by an agent. */
export const LOCK = DAY;

/** What a person's agent may say about one slot. Nothing else is ever said. */
export const FREE = "free";
export const MOVABLE = "movable";
export const NO = "no";

const DAY_STARTS = 8 * 60;
const DAY_ENDS = 21 * 60;

export const toMinutes = (local) => Date.parse(`${local}:00Z`) / 60000;
export const toLocal = (minutes) => new Date(minutes * 60000).toISOString().slice(0, 16);

const overlaps = (a, b) => a.start < b.end && b.start < a.end;
const clashes = (events, slot) => events.filter((event) => event.level !== LEVEL.OPEN && overlaps(event, slot));

export const isLocked = (event, now) => event.start - now < LOCK;

/**
 * The nearest new time for an event: same hour on a near day first, then any hour.
 * Something that takes the whole day has no hour: it goes to the nearest day that no other
 * whole-day thing needs, and the hours of that day do not matter.
 */
export function newTimeFor(events, event, now, taken = [], days = 7) {
  const length = event.end - event.start;
  if (event.allDay) {
    const inTheWay = [...events.filter((other) => other.id !== event.id && other.allDay && other.level !== LEVEL.FLEXIBLE), ...taken];
    for (let day = 1; day <= days; day++) {
      const start = event.start + day * DAY;
      if (!clashes(inTheWay, { start, end: start + length }).length) return start;
    }
    return null;
  }
  const others = [...events.filter((other) => other.id !== event.id), ...taken];
  const fits = (start) => {
    const minute = ((start % DAY) + DAY) % DAY;
    return start - now >= LOCK && minute >= DAY_STARTS && minute + length <= DAY_ENDS
      && !clashes(others, { start, end: start + length }).length;
  };
  for (let day = 1; day <= days; day++) {
    if (fits(event.start + day * DAY)) return event.start + day * DAY;
  }
  for (let step = 30; step <= days * DAY; step += 30) {
    if (fits(event.start + step)) return event.start + step;
  }
  return null;
}

/**
 * Whether a slot can be used, and what would have to move. `moves` is for the owner only.
 *
 * Flexible events may move. Important ones may move only when `important` is set, which
 * the asker does after a first round found nobody. Fixed ones never do.
 */
export function look(events, slot, now, { important = false } = {}) {
  if (slot.start < now) return { status: NO, moves: [] };
  const hits = clashes(events, slot);
  if (!hits.length) return { status: FREE, moves: [] };
  const lowest = important ? LEVEL.IMPORTANT : LEVEL.FLEXIBLE;
  const moves = [];
  const taken = [slot];
  for (const event of hits) {
    if (event.level < lowest || isLocked(event, now)) return { status: NO, moves: [] };
    const start = newTimeFor(events, event, now, taken);
    if (start === null) return { status: NO, moves: [] };
    const end = start + event.end - event.start;
    moves.push({ id: event.id, start, end });
    taken.push({ start, end });
  }
  return { status: MOVABLE, moves };
}

/** Move the events a confirmed request needs. Returns a new list. */
export const applyMoves = (events, moves) => events.map((event) => {
  const move = moves.find((item) => item.id === event.id);
  return move ? { ...event, start: move.start, end: move.end } : event;
});

/**
 * Whose turn it is: fewest turns first, then the longest since the last one, then whoever
 * need not move anything. `answers` is {person: status}. `ledger` lists past turns.
 */
export function whoseTurn(answers, ledger, task) {
  const history = (person) => {
    const mine = ledger.filter((turn) => turn.task === task && turn.person === person);
    return { count: mine.length, last: Math.max(-Infinity, ...mine.map((turn) => turn.at)) };
  };
  const able = Object.keys(answers).filter((person) => answers[person] !== NO);
  return able.map((person) => ({ person, status: answers[person], ...history(person) }))
    .sort((a, b) => a.count - b.count || (a.last === b.last ? 0 : a.last - b.last)
      || (a.status === FREE ? 0 : 1) - (b.status === FREE ? 0 : 1)
      || (a.person < b.person ? -1 : 1));
}

// Words that change from one telling to the next without changing the task.
const LIGHT = new Set("a an the to from for of on in at with and is it who whose turn can will please take takes taking took bring brings bringing do does doing get gets getting go goes going drive drives driving give gives giving".split(" "));
const essence = (label) => {
  const words = label.normalize("NFKC").toLowerCase().replace(/['’]s\b/g, "").match(/[\p{L}\p{M}\p{N}]+/gu) || [];
  const kept = words.filter((word) => !LIGHT.has(word));
  return [...new Set(kept.length ? kept : words)].sort().join(" ");
};

/**
 * The name the circle already counts this task under, or the label itself when it is new.
 * People and models word a task differently each time, and a new name would lose the count.
 */
export function sameTask(label, tasks) {
  return tasks.find((task) => task === label) ?? tasks.find((task) => essence(task) === essence(label)) ?? label;
}

/** Start times to ask about: every half hour of each day's window, within the limit. */
export function candidateSlots({ firstDay, days, from, to, length }, now, limit = 60) {
  const slots = [];
  for (let day = 0; day < days; day++) {
    for (let start = firstDay + day * DAY + from; start + length <= firstDay + day * DAY + to; start += 30) {
      if (start > now) slots.push({ start, end: start + length });
    }
  }
  return slots.slice(0, limit);
}

/**
 * Up to three times that work for everyone: fewest people moving something first, then
 * sparing whoever gave way last, then the earliest. They fall on different days when they can.
 */
export function bestTimes(slots, answers, gaveWay = [], count = 3) {
  const people = Object.keys(answers);
  const options = slots.map((slot, i) => {
    const moving = people.filter((person) => answers[person][i] === MOVABLE);
    const debt = moving.reduce((sum, person) => sum + gaveWay.filter((name) => name === person).length, 0);
    return { ...slot, moving, debt, works: people.every((person) => [FREE, MOVABLE].includes(answers[person][i])) };
  }).filter((option) => option.works)
    .sort((a, b) => a.moving.length - b.moving.length || a.debt - b.debt || a.start - b.start);
  // Different days first, as long as that costs nobody an extra move; then the same days.
  const chosen = [];
  const day = (option) => Math.floor(option.start / DAY);
  const take = (fits) => { for (const option of options) if (chosen.length < count && !clashes(chosen, option).length && fits(option)) chosen.push(option); };
  take((option) => option.moving.length === options[0].moving.length && !chosen.some((other) => day(other) === day(option)));
  take(() => true);
  return chosen.map(({ start, end, moving }) => ({ start, end, moving }));
}
