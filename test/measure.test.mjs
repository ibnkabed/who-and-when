import test from "node:test";
import assert from "node:assert/strict";
import { faults, measureBookings } from "../measure/bookings.mjs";
import { measureFairness } from "../measure/fairness.mjs";
import { measureSecrets } from "../measure/secrets.mjs";

test("random bookings hold up to a second reading of the calendars", async () => {
  const { settled, faults: found, titlesOut } = await measureBookings({ rounds: 25, seed: 5 });
  assert.ok(settled > 50);
  assert.deepEqual([found, titlesOut], [{}, 0]);
});

test("the second reading does notice a wrong booking", () => {
  const event = (id, level, start, end, more = {}) => ({ id, level, start, end, ...more });
  const booked = { id: "b", start: 5000, end: 5060 };
  const placed = event("new", 1, 5000, 5060, { ask: "b" });
  const check = (before, after) => faults(before, [placed, ...after], booked, { now: 0 });
  assert.deepEqual(check([event("a", 3, 5000, 5030)], [event("a", 3, 6440, 6470)]), []);
  assert.ok(check([event("a", 1, 5000, 5030)], [event("a", 1, 6440, 6470)]).length);
  assert.ok(check([event("a", 1, 5000, 5030)], [event("a", 1, 5000, 5030)]).length);
  assert.ok(check([event("a", 3, 5000, 5030)], []).length);
});

test("strangers and members with a changed program learn nothing and change nothing", async () => {
  const { tried, leaked, let_in } = await measureSecrets();
  assert.ok(tried > 100);
  assert.deepEqual([leaked, let_in], [[], []]);
});

test("the busiest person carries less than with a vote or with whoever says yes first", () => {
  const [ours, vote, first] = measureFairness({ circles: 50 });
  assert.ok(ours.most < 0.28 && ours.most < vote.most && ours.most < first.most);
});
