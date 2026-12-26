import test from "node:test";
import assert from "node:assert/strict";
import * as rules from "../core/rules.js";

const at = rules.toMinutes;
const now = at("2027-01-04T10:00"); // a Monday
const slot = { start: at("2027-01-07T15:00"), end: at("2027-01-07T17:00") };
const event = (level, start = "2027-01-07T15:30", end = "2027-01-07T16:30") => ({ id: `e${level}${start}`, title: "x", level, start: at(start), end: at(end) });

test("flexible events may move, important ones only when asked again, fixed ones never", () => {
  assert.equal(rules.look([], slot, now).status, "free");
  assert.equal(rules.look([event(3)], slot, now).status, "movable");
  assert.equal(rules.look([event(2)], slot, now).status, "no");
  assert.equal(rules.look([event(2)], slot, now, { important: true }).status, "movable");
  assert.equal(rules.look([event(1)], slot, now, { important: true }).status, "no");
  assert.equal(rules.look([event(3), event(1, "2027-01-07T16:30", "2027-01-07T18:00")], slot, now).status, "no");
});

test("nothing inside 24 hours moves, whatever its level", () => {
  const start = at("2027-01-07T15:30");
  assert.equal(rules.look([event(3)], slot, start - rules.LOCK).status, "movable");
  assert.equal(rules.look([event(3)], slot, start - rules.LOCK + 1).status, "no");
});

test("a moved event keeps its length and lands on a free time outside the lock", () => {
  const busyFriday = event(1, "2027-01-08T15:00", "2027-01-08T17:00");
  const events = [event(3), busyFriday];
  const { moves } = rules.look(events, slot, now);
  assert.equal(rules.toLocal(moves[0].start), "2027-01-09T15:30");
  const after = rules.applyMoves(events, moves);
  assert.equal(rules.look(after, slot, now).status, "free");
  assert.equal(after[0].end - after[0].start, 60);
});

test("something that takes the whole day moves to another day, past days that are taken", () => {
  const wholeDay = (level, date, days = 1) => ({ ...event(level, `${date}T00:00`), end: at(`${date}T00:00`) + days * rules.DAY, allDay: true });
  const garage = wholeDay(3, "2027-01-07");
  const events = [garage, wholeDay(1, "2027-01-08"), wholeDay(0, "2027-01-09"), event(1, "2027-01-09T10:00", "2027-01-09T11:00")];
  const { status, moves } = rules.look(events, slot, now);
  assert.equal(status, "movable");
  assert.equal(rules.toLocal(moves[0].start), "2027-01-09T00:00");
  assert.equal(rules.look([wholeDay(1, "2027-01-07")], slot, now, { important: true }).status, "no");
  // A holiday longer than a week has nowhere near to go.
  assert.equal(rules.look([wholeDay(3, "2027-01-04", 9)], slot, now).status, "no");
});

test("two events that must both move never land on each other", () => {
  const events = [event(3, "2027-01-07T15:00", "2027-01-07T16:00"), event(3, "2027-01-07T16:00", "2027-01-07T17:00")];
  const { moves } = rules.look(events, slot, now);
  assert.equal(moves.length, 2);
  assert.ok(moves[0].end <= moves[1].start || moves[1].end <= moves[0].start);
});

test("the turn goes to whoever took fewest, then waited longest, not to whoever is free", () => {
  const ledger = [["jack", 1], ["ryan", 2], ["emma", 3], ["emma", 4], ["emma", 5]].map(([person, when]) => ({ task: "doctor", person, at: when }));
  assert.equal(rules.whoseTurn({ emma: "free", jack: "no", ryan: "movable" }, ledger, "doctor")[0].person, "ryan");
  assert.equal(rules.whoseTurn({ emma: "free", jack: "free", ryan: "free" }, ledger, "doctor")[0].person, "jack");
  assert.equal(rules.whoseTurn({ emma: "no", jack: "no" }, ledger, "doctor").length, 0);
});

test("three times that do not overlap, fewest moves first, sparing whoever gave way", () => {
  const slots = rules.candidateSlots({ firstDay: at("2027-01-07T00:00"), days: 1, from: 540, to: 780, length: 60 }, now);
  assert.equal(slots.length, 7);
  const answers = { emma: Array(7).fill("free"), ryan: ["movable", "movable", "no", "no", "free", "no", "movable"] };
  const options = rules.bestTimes(slots, answers);
  assert.deepEqual(options.map((option) => rules.toLocal(option.start).slice(11)), ["11:00", "09:00", "12:00"]);
  const two = [{ start: 0, end: 60 }, { start: 60, end: 120 }];
  assert.deepEqual(rules.bestTimes(two, { a: ["movable", "free"], b: ["free", "movable"] }, ["a"])[0].moving, ["b"]);
});

test("times are spread over days when nobody has to move more for it", () => {
  const slots = rules.candidateSlots({ firstDay: at("2027-01-07T00:00"), days: 3, from: 540, to: 660, length: 60 }, now);
  const options = rules.bestTimes(slots, { emma: slots.map(() => "free") });
  assert.deepEqual(options.map((option) => rules.toLocal(option.start)), ["2027-01-07T09:00", "2027-01-08T09:00", "2027-01-09T09:00"]);
});

test("a task keeps its count when it is worded another way, and different tasks stay apart", () => {
  const tasks = ["Take Grandpa Joe to the doctor", "Bring breakfast"];
  for (const label of ["Grandpa Joe to the doctor", "taking grandpa joe to the doctor", "Drive Grandpa Joe to the doctor's"]) assert.equal(rules.sameTask(label, tasks), tasks[0], label);
  assert.equal(rules.sameTask("breakfast", tasks), tasks[1]);
  for (const label of ["Take Grandpa Joe to the dentist", "Cook breakfast", "Take Grandma to the doctor", "Bring it"]) assert.equal(rules.sameTask(label, tasks), label, label);
});
