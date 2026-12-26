import test from "node:test";
import assert from "node:assert/strict";
import { Home, emptyState } from "../core/home.js";
import { seal } from "../core/seal.js";
import { NOW, TASK, TIME_ZONE, calendars, ledger, members, ownerKey, privateWords, secrets } from "../dev/people.mjs";

/** Three homes joined by a wire that records everything that leaves each one. */
function circle(change = {}) {
  const homes = {};
  const states = {};
  const wire = [];
  let now = NOW;
  const away = new Set();
  const feed = { text: "" };
  const call = async (origin, path, body, headers = {}) => {
    const { id } = members.find((member) => member.url === origin);
    const response = await homes[id].handle(new Request(origin + path, { method: "POST", body: JSON.stringify(body), headers }));
    const reply = await response.json();
    return { id, status: response.status, reply };
  };
  for (const { id } of members) {
    states[id] = emptyState(structuredClone(change[id] || calendars[id]), structuredClone(ledger));
    homes[id] = new Home({ me: id, secret: secrets[id], circle: { timeZone: TIME_ZONE, members }, ownerKey: ownerKey(id), now: () => now,
      fetcher: async () => new Response(feed.text), send: async (url, body) => {
        if (away.has(url)) throw new Error("away");
        wire.push({ from: id, body });
        return (await call(new URL(url).origin, new URL(url).pathname, body)).reply;
      } },
    { get: async () => states[id], put: async (next) => { states[id] = next; } });
  }
  const origin = (id) => members.find((member) => member.id === id).url;
  return {
    states, homes, wire, away, feed, later: (minutes) => { now += minutes; },
    own: async (id, path, body = {}) => (await call(origin(id), path, body, { "X-Owner-Key": ownerKey(id) })),
    guest: async (id, path, body = {}) => { const result = await call(origin(id), path, body); wire.push({ from: id, body: result.reply }); return result; },
  };
}
const THURSDAY = { kind: "turn", label: TASK, start: "2027-01-07T15:00", end: "2027-01-07T17:00" };

async function round(net, asker, question) {
  const { reply: ask } = await net.own(asker, "/api/ask", question);
  const answers = [];
  for (const { id } of members) if (id !== asker) answers.push((await net.guest(id, "/api/answer", { pass: ask.pass })).reply);
  const { reply } = await net.own(asker, "/api/decide", { askId: ask.askId, answers: answers.map((answer) => answer.sealed) });
  return { ask, answers, decision: reply };
}
const unsealed = (wire) => JSON.stringify(wire).replace(/[\w-]{20,}(?=\.)/g, (part) => Buffer.from(part, "base64url").toString("utf8"));

test("who: Ryan's turn, his haircut moves only after his own yes, everyone's ledger agrees", async () => {
  const net = circle();
  const { ask, answers, decision } = await round(net, "emma", THURSDAY);
  assert.deepEqual(answers.map((answer) => answer.summary), ["Jack is not available.", "Ryan can, if something moves."]);
  assert.equal(decision.person, "Ryan");
  const haircut = () => net.states.ryan.events.find((event) => event.level === 3).start;
  const before = haircut();
  await net.own("emma", "/api/send", { askId: ask.askId });
  assert.equal(haircut(), before);
  const { reply: mine } = await net.own("ryan", "/api/mine");
  assert.equal(mine.requests[0].moves[0].to, "2027-01-08T15:30");
  await net.own("ryan", "/api/reply", { id: ask.askId, yes: true });
  assert.equal(haircut(), before + 1440);
  assert.equal((await net.own("emma", "/api/status", { askId: ask.askId })).reply.stage, "settled");
  for (const { id } of members) assert.equal(net.states[id].ledger.filter((entry) => entry.task === TASK).at(-1).person, "ryan");
  assert.deepEqual(net.states.jack.events, calendars.jack);
});

test("when: three times for all, and one no leaves every calendar as it was", async () => {
  const net = circle();
  const question = { kind: "meeting", label: "Plan Grandpa's care", firstDay: "2027-01-06", days: 1, fromHour: 10, toHour: 21, minutes: 60 };
  const { ask, decision } = await round(net, "emma", question);
  assert.equal(decision.options.length, 3);
  await net.own("emma", "/api/send", { askId: ask.askId, option: 2 });
  await net.own("jack", "/api/reply", { id: ask.askId, yes: true });
  await net.own("ryan", "/api/reply", { id: ask.askId, yes: false });
  assert.equal((await net.own("emma", "/api/status", { askId: ask.askId })).reply.stage, "declined");
  for (const { id } of members) assert.deepEqual(net.states[id].events, calendars[id]);
  const again = await round(net, "emma", question);
  await net.own("emma", "/api/send", { askId: again.ask.askId, option: 1 });
  for (const id of ["jack", "ryan"]) await net.own(id, "/api/reply", { id: again.ask.askId, yes: true });
  for (const { id } of members) assert.equal(net.states[id].events.length, calendars[id].length + 1);
});

test("no title, and no exact time of an event, ever crosses the wire", async () => {
  const net = circle();
  const { ask } = await round(net, "emma", THURSDAY);
  await net.own("emma", "/api/send", { askId: ask.askId });
  await net.own("ryan", "/api/reply", { id: ask.askId, yes: true });
  await round(net, "jack", { kind: "meeting", label: "Dinner", firstDay: "2027-01-06", days: 3, minutes: 60 });
  const seen = unsealed(net.wire);
  assert.ok(seen.includes(`"statuses"`) && seen.includes(TASK)); // the reader really opens sealed notes
  for (const { id } of members) {
    for (const word of privateWords(id)) assert.ok(!seen.includes(word), word);
  }
  const haircut = calendars.ryan[0];
  assert.ok(!seen.includes(String(haircut.start + 1440))); // where it moved to
});

test("strangers, forgers, old passes and altered answers are refused", async () => {
  const net = circle();
  const { reply: ask } = await net.own("emma", "/api/ask", THURSDAY);
  const refused = async (pass) => assert.equal((await net.guest("ryan", "/api/answer", { pass })).status, 403);
  await refused(undefined);
  await refused("abc.def");
  await refused(await seal(secrets.jack, { type: "pass", from: "emma", expires: NOW + 5, body: { id: "x", kind: "turn", slots: [], people: ["ryan"] } }));
  const answer = (await net.guest("ryan", "/api/answer", { pass: ask.pass })).reply.sealed;
  await refused(answer); // a note of another type
  const [payload, signature] = answer.split(".");
  const changed = Buffer.from(Buffer.from(payload, "base64url").toString().replace("movable", "no")).toString("base64url");
  const { reply } = await net.own("emma", "/api/decide", { askId: ask.askId, answers: [`${changed}.${signature}`] });
  assert.ok(reply.noAnswerFrom.includes("Ryan"));
  // Looking works as a GET, and nothing else does.
  const get = async (path, key) => (await net.homes.emma.handle(new Request(`http://127.0.0.1:4101${path}`, { headers: { "X-Owner-Key": key } }))).status;
  assert.deepEqual([await get(`/api/status?askId=${ask.askId}`, ownerKey("emma")), await get("/api/mine", ownerKey("emma")), await get("/api/mine", "x"), await get("/api/send", ownerKey("emma"))], [200, 200, 401, 405]);
  net.later(11);
  await refused(ask.pass);
  for (const path of ["/api/mine", "/api/ask", "/api/decide", "/api/send", "/api/status", "/api/reply"]) assert.equal((await net.guest("ryan", path)).status, 401);
});

test("in an emergency, whoever is next is asked at once, and still has to say yes", async () => {
  const net = circle({ jack: [] });
  const { ask } = await round(net, "emma", { ...THURSDAY, start: "2027-01-07T13:00", end: "2027-01-07T14:00", people: ["ryan"] });
  await net.own("emma", "/api/send", { askId: ask.askId });
  await net.own("ryan", "/api/reply", { id: ask.askId, yes: true });
  net.later(3 * 1440); // Thursday morning: well inside the 24 hours
  assert.equal((await net.own("jack", "/api/cant", { id: ask.askId })).status, 404); // not his to drop
  await net.own("ryan", "/api/cant", { id: ask.askId });
  const { reply: emma } = await net.own("emma", "/api/mine");
  assert.equal(emma.requests[0].label, TASK); // Ryan is out and Jack was not in this question
  assert.equal(emma.requests[0].fromYou, true);
  await net.own("emma", "/api/reply", { id: emma.requests[0].id, yes: true });
  for (const { id } of members) assert.deepEqual(net.states[id].ledger.filter((entry) => entry.task && entry.id).map((entry) => entry.person), ["emma"]);
  assert.ok(!net.states.ryan.events.some((event) => event.ask));
});

test("a server that was away gets its note later, once", async () => {
  const net = circle();
  const { ask } = await round(net, "emma", THURSDAY);
  const ryan = "http://localhost:4103/api/note";
  net.away.add(ryan);
  await net.own("emma", "/api/send", { askId: ask.askId });
  assert.equal(Object.keys(net.states.ryan.inbox).length, 0);
  net.away.delete(ryan);
  net.later(2);
  await net.own("emma", "/api/mine");
  await net.own("emma", "/api/mine");
  assert.equal(Object.keys(net.states.ryan.inbox).length, 1);
  assert.equal(net.states.emma.outbox.length, 0);
});

test("a linked calendar counts, stays private, and a move waits until its owner makes it", async () => {
  const net = circle({ ryan: [] });
  const feed = (hour) => ["BEGIN:VCALENDAR", "BEGIN:VEVENT", "UID:h1", "SUMMARY:Barber on Main", `DTSTART:20270107T${hour}3000Z`, `DTEND:20270107T${hour}5900Z`, "END:VEVENT", "END:VCALENDAR"].join("\r\n");
  net.feed.text = feed(20); // 3:30 pm in New York
  const url = "https://calendar.google.com/calendar/ical/ryan/private-abc/basic.ics";
  assert.equal((await net.own("ryan", "/api/calendar/link", { url: "https://example.com/a.ics" })).status, 400);
  assert.equal((await net.own("ryan", "/api/calendar/link", { url })).reply.events, 1);
  assert.equal((await round(net, "emma", THURSDAY)).answers[1].status, "no"); // unsorted events count as fixed
  await net.own("ryan", "/api/level", { id: "h1", level: 3 });
  const { ask, answers } = await round(net, "emma", THURSDAY);
  assert.equal(answers[1].status, "movable");
  await net.own("emma", "/api/send", { askId: ask.askId });
  await net.own("ryan", "/api/reply", { id: ask.askId, yes: true });
  let { reply } = await net.own("ryan", "/api/mine");
  assert.equal(reply.toMove[0].start, "2027-01-08T15:30");
  assert.ok(!JSON.stringify(reply).includes("private-abc")); // the link itself is never shown again
  net.feed.text = feed(23); // Ryan moved it himself, to another time
  net.later(20);
  ({ reply } = await net.own("ryan", "/api/mine"));
  assert.equal(reply.toMove.length, 0);
  assert.equal(reply.events.find((event) => event.id === "h1").start, "2027-01-07T18:30");
  const seen = unsealed(net.wire);
  assert.ok(!seen.includes("Barber") && !seen.includes("private-abc"));
});

test("who: other words for the same task still count the turns, and a new task says so", async () => {
  const net = circle();
  const { ask, decision } = await round(net, "emma", { ...THURSDAY, label: "Grandpa Joe to the doctor" });
  assert.equal(ask.task, TASK);
  assert.equal(decision.person, "Ryan");
  const { reply } = await net.own("emma", "/api/ask", { ...THURSDAY, label: "Water the plants" });
  assert.deepEqual([reply.newTask, reply.knownTasks], [true, [TASK]]);
});

test("a time that has passed is refused, with today's date", async () => {
  const net = circle();
  const turn = await net.own("emma", "/api/ask", { ...THURSDAY, start: "2024-01-07T15:00", end: "2024-01-07T17:00" });
  const meeting = await net.own("emma", "/api/ask", { kind: "meeting", label: "Plan", firstDay: "2024-01-07" });
  for (const { reply } of [turn, meeting]) assert.equal(reply.reason, "That time has passed. Now it is Monday, 2027-01-04 10:00.");
});

test("the agent's tools need no id: they mean the owner's latest question", async () => {
  const net = circle();
  await round(net, "emma", { ...THURSDAY, label: "Water the plants" });
  const { ask } = await round(net, "emma", THURSDAY);
  const { reply } = await net.own("emma", "/api/status");
  assert.deepEqual([reply.askId, reply.label], [ask.askId, TASK]);
  assert.equal((await circle().own("emma", "/api/status")).status, 404);
});

test("a meeting keeps to the days named, and every time also comes in words", async () => {
  const net = circle();
  const { ask, decision } = await round(net, "emma", { kind: "meeting", label: "Plan the trip", firstDay: "2027-01-06", days: 3, fromHour: 12, toHour: 17, onlyDays: ["2027-01-06", "2027-01-08"] });
  assert.ok(decision.options.every((option) => /^(Wednesday|Friday), January/.test(option.when)));
  const { reply } = await net.own("emma", "/api/send", { askId: ask.askId, option: 2 });
  assert.equal(reply.when, decision.options[1].when);
});

test("days named one by one win over a first day that disagrees with them", async () => {
  const net = circle();
  const { reply } = await net.own("emma", "/api/ask", { kind: "meeting", label: "Plan the trip", firstDay: "2027-01-04", fromHour: 12, toHour: 17, onlyDays: ["2027-01-08", "2027-01-06"] });
  assert.deepEqual([reply.ok, reply.lookedAt], [true, ["Wednesday, January 6", "Friday, January 8"]]);
});

const freeCircle = () => circle({ emma: [], jack: [], ryan: [] });
const lineOf = async (net) => (await net.own("emma", "/api/mine")).reply.asks.map((ask) => [ask.stage, ask.waitingFor || [], ask.nobody || false]);

test("no reply: the next person is asked, and the first one's request closes", async () => {
  const net = freeCircle();
  const { ask } = await round(net, "emma", THURSDAY);
  await net.own("emma", "/api/send", { askId: ask.askId });
  assert.deepEqual(await lineOf(net), [["waiting", ["Ryan"], false]]);
  await net.own("emma", "/api/next", { askId: ask.askId });
  assert.deepEqual(await lineOf(net), [["waiting", ["Jack"], false]]);
  assert.equal((await net.own("ryan", "/api/mine")).reply.requests.length, 0);
  assert.equal((await net.own("ryan", "/api/reply", { id: ask.askId, yes: true })).status, 404);
  const { reply: status } = await net.own("emma", "/api/status");
  assert.deepEqual([status.waitingFor, status.declinedBy, status.noReplyFrom], [["Jack"], [], ["Ryan"]]);
});

test("a no leads on to the next person, then to nobody, and the same time is not asked of them again", async () => {
  const net = freeCircle();
  let { ask: { askId } } = await round(net, "emma", THURSDAY);
  await net.own("emma", "/api/send", { askId });
  for (const id of ["ryan", "jack", "emma"]) {
    const { reply } = await net.own(id, "/api/mine");
    assert.equal(reply.requests.length, 1, id);
    await net.own(id, "/api/reply", { id: reply.requests[0].id, yes: false });
    askId = (await net.own("emma", "/api/mine")).reply.asks[0].askId;
    await net.own("emma", "/api/next", { askId });
  }
  assert.deepEqual(await lineOf(net), [["declined", [], true]]);
  const { decision } = await round(net, "emma", THURSDAY);
  assert.equal(decision.ok, false);
  assert.match(decision.reason, /^You already asked Ryan and Jack and yourself about this time/);
  assert.equal((await round(net, "emma", { ...THURSDAY, start: "2027-01-08T15:00", end: "2027-01-08T17:00" })).decision.person, "Ryan");
});

test("a meeting goes on without someone whose site is away, and a refused time is left out next time", async () => {
  const net = freeCircle();
  const question = { kind: "meeting", label: "Plan the trip", firstDay: "2027-01-06", days: 1, fromHour: 12, toHour: 17, minutes: 60 };
  const { reply: ask } = await net.own("emma", "/api/ask", question);
  const jack = (await net.guest("jack", "/api/answer", { pass: ask.pass })).reply.sealed;
  const { reply: stuck } = await net.own("emma", "/api/decide", { askId: ask.askId, answers: [jack] });
  assert.deepEqual([stuck.ok, stuck.canGoOn, stuck.noAnswerFrom], [false, true, ["Ryan"]]);
  const { reply: found } = await net.own("emma", "/api/decide", { askId: ask.askId, without: true });
  assert.equal(found.options.length, 3);
  const { reply: sent } = await net.own("emma", "/api/send", { askId: ask.askId });
  assert.deepEqual(sent.waitingFor, ["Jack"]);
  await net.own("jack", "/api/reply", { id: ask.askId, yes: false });
  const again = await round(net, "emma", question);
  assert.ok(again.decision.options.every((option) => option.start !== found.options[0].start));
  const alone = (await net.own("emma", "/api/ask", question)).reply;
  assert.equal((await net.own("emma", "/api/decide", { askId: alone.askId, without: true })).reply.canGoOn, false);
});

test("called off: it closes for everyone, even when the request comes after the news", async () => {
  const net = freeCircle();
  const { ask } = await round(net, "emma", THURSDAY);
  net.away.add("http://localhost:4103/api/note");
  await net.own("emma", "/api/send", { askId: ask.askId });
  net.away.clear();
  await net.own("emma", "/api/off", { askId: ask.askId });
  net.later(2);
  await net.own("emma", "/api/mine");
  assert.deepEqual([(await net.own("ryan", "/api/mine")).reply.requests.length, await lineOf(net)], [0, []]);
  assert.equal((await net.own("emma", "/api/off", { askId: ask.askId })).status, 409);
});
