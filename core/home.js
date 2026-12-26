// One person's own server. It alone holds that person's calendar.
//
// Three doors:
//   owner  the person themself, with their owner key: see the calendar, ask, answer
//   guest  a member's agent, with a pass sealed by the circle: learns free, movable or no
//   peer   another member's server, with a sealed note: requests, replies, outcomes
//
// It is written against fetch's Request and Response, so the same file runs in Node and
// in a Cloudflare Worker. `store` needs async get() and put(state).

import * as rules from "./rules.js";
import { open, seal } from "./seal.js";
import { fetchCalendar, readCalendar, readLink, toGoogle, toIcs } from "./calendars.js";

const PASS_MINUTES = 10;
const NOTE_MINUTES = 10;
const PASSES_PER_DAY = 12;
const MOST_TIMES = 60; // in one question
const SHORTEST = 15; // minutes
const SAMPLE_PASSES = 200;
const MAX_BODY = 40_000;
const MAX_FILE = 3_000_000;
const SYNC_AFTER = 15;
const RETRY_AFTER = 1;
const AHEAD = 90 * rules.DAY;

export class Refusal extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

export const MOST_PEOPLE = 5;
const INVITE_DAYS = 7;

export const plainText = (value, limit) => {
  const text = String(value ?? "").replace(/[\u0000-\u001f\u007f]+/g, " ").trim().slice(0, limit);
  if (!text) throw new Refusal(400, "Say what it is for.");
  return text;
};
/** Names reach the other people's agents, so a name is a name: letters, and little else. */
export const personName = (value) => {
  const name = String(value ?? "").normalize("NFC").trim().replace(/\s+/g, " ");
  if (!/^\p{L}[\p{L}\p{M}'’. -]{0,23}$/u.test(name) || name.split(" ").length > 3) throw new Refusal(400, "Use a short name, in letters.");
  return name;
};
const time = (value) => {
  const minutes = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(String(value)) ? rules.toMinutes(value) : NaN;
  if (!Number.isFinite(minutes)) throw new Refusal(400, "Give the time as YYYY-MM-DDTHH:MM.");
  return minutes;
};
const whole = (value, low, high, name) => {
  if (!Number.isInteger(value) || value < low || value > high) throw new Refusal(400, `${name} must be from ${low} to ${high}.`);
  return value;
};
const words = (minutes, options) => new Date(minutes * 60000).toLocaleString("en-US", { timeZone: "UTC", ...options });
const clock = { hour: "numeric", minute: "2-digit" };
/** The time in words for an agent to repeat, so that it never works out a weekday itself. */
const inWords = (slot) => `${words(slot.start, { weekday: "long", month: "long", day: "numeric" })}, ${words(slot.start, clock)} to ${words(slot.end, clock)}`;
const show = (slot) => ({ start: rules.toLocal(slot.start), end: rules.toLocal(slot.end) });

export class Home {
  /**
   * config: {me, secret, circle: {timeZone, members: [{id, name, url, publicKey}]},
   * ownerKey, now, send, fetcher}. A circle that people can join is kept in the state
   * instead, as {name, timeZone, creator, members}, and needs config.inviteLink(token).
   */
  constructor(config, store) {
    this.config = config;
    this.store = store;
    this.queue = Promise.resolve();
  }

  /** Work on the state one job at a time, so two requests can never take one slot. */
  locked(job) {
    const run = async () => {
      const state = await this.load();
      try { return await job(state); } finally { await this.store.put(state); }
    };
    const result = this.queue.then(run, run);
    this.queue = result.then(() => undefined, () => undefined);
    return result;
  }

  async load() {
    const state = await this.store.get();
    this.circle = state.circle || this.config.circle;
    return state;
  }

  async handle(request) {
    const { pathname: path, searchParams } = new URL(request.url);
    try {
      // Looking is a GET and changes nothing. Everything else is a POST.
      const looking = request.method === "GET" && ["/api/mine", "/api/status"].includes(path);
      if (request.method !== "POST" && !looking) throw new Refusal(405, "Use POST.");
      const raw = looking ? JSON.stringify(Object.fromEntries(searchParams)) : await request.text();
      if (raw.length > (path === "/api/calendar/file" ? MAX_FILE : MAX_BODY)) throw new Refusal(413, "That is too long.");
      let body;
      try { body = JSON.parse(raw || "{}"); } catch { throw new Refusal(400, "Not JSON."); }
      if (typeof body !== "object" || !body || Array.isArray(body)) throw new Refusal(400, "Not a request.");
      const owner = {
        "/api/ask": this.ask, "/api/decide": this.decide, "/api/send": this.sendRequests, "/api/status": this.status, "/api/mine": this.mine, "/api/reply": this.reply, "/api/cant": this.cant, "/api/next": this.next, "/api/off": this.callOff,
        "/api/event": this.addEvent, "/api/event/remove": this.removeEvent, "/api/level": this.setLevel, "/api/moved": this.markMoved,
        "/api/calendar/link": this.linkCalendar, "/api/calendar/file": this.addFile, "/api/calendar/remove": this.removeCalendar,
        "/api/invite": this.invite, "/api/invite/cancel": this.cancelInvite,
      }[path];
      const door = owner || { "/api/answer": this.answer, "/api/note": this.receive }[path];
      if (!door) throw new Refusal(404, "Nothing here.");
      if (owner && request.headers.get("X-Owner-Key") !== this.config.ownerKey) throw new Refusal(401, "Only the owner of this page can do that.");
      if (["/api/mine", "/api/answer", "/api/ask"].includes(path)) await this.sync();
      const reply = await this.locked((state) => door.call(this, body, state));
      await this.flush();
      return Response.json(reply, { headers: { "Cache-Control": "no-store" } });
    } catch (error) {
      const known = error instanceof Refusal;
      if (!known) console.error(error);
      return Response.json({ ok: false, reason: known ? error.message : "Something went wrong here." }, { status: known ? error.status : 500 });
    }
  }

  get now() { return this.config.now(); }
  get zone() { return this.circle.timeZone; }
  get members() { return this.circle.members; }
  member(id) { return this.members.find((member) => member.id === id); }
  nameOf(id) { return this.member(id).name; }
  sealFor(type, body, minutes) { return seal(this.config.secret, { type, from: this.config.me, expires: this.now + minutes, body: this.config.visit ? { ...body, visit: this.config.visit } : body }); }
  open(type, sealed) { return open(this.members, type, sealed, this.now); }
  tell(state, text) { state.news = [{ at: this.now, text }, ...state.news].slice(0, 20); }

  // --- The circle ---------------------------------------------------------------

  /** An id the agents can read in a tool name: jack, jack2, person. */
  static idFor(name, members) {
    const plain = name.normalize("NFKD").toLowerCase().replace(/[^a-z]/g, "");
    const base = plain && !(plain in {}) ? plain : "person";
    let id = base;
    for (let i = 2; members.some((member) => member.id === id); i++) id = `${base}${i}`;
    return id;
  }

  about() { return this.locked(() => ({ me: this.config.me, timeZone: this.zone, members: structuredClone(this.members) })); }

  openInvites(state) { return (state.invites = state.invites.filter((invite) => invite.expires > this.now)); }

  /** Only the one who started the circle lets people in, so everyone's list stays the same. */
  invite(body, state) {
    if (state.circle?.sample) throw new Refusal(403, "This is a sample. Start a circle of your own to invite people.");
    if (state.circle?.creator !== this.config.me) throw new Refusal(403, "Only the person who started this circle can invite.");
    const name = personName(body.name);
    const invites = this.openInvites(state);
    if (this.members.length + invites.length >= MOST_PEOPLE) throw new Refusal(409, `A circle holds up to ${MOST_PEOPLE} people.`);
    if ([...this.members, ...invites].some((item) => item.name.toLowerCase() === name.toLowerCase())) throw new Refusal(409, `There is already a ${name} here. Add an initial.`);
    const token = [...crypto.getRandomValues(new Uint8Array(24))].map((byte) => byte.toString(16).padStart(2, "0")).join("");
    invites.push({ id: crypto.randomUUID(), name, token, expires: this.now + INVITE_DAYS * rules.DAY });
    return { ok: true, link: this.config.inviteLink(token) };
  }

  cancelInvite(body, state) {
    state.invites = state.invites.filter((invite) => invite.id !== body.id);
    return { ok: true };
  }

  invited(token, state) {
    const invite = this.openInvites(state).find((item) => item.token === token);
    if (!invite) throw new Refusal(404, "This invitation is no longer open. Ask for a new one.");
    return invite;
  }

  invitation(token, state) {
    const { name } = this.invited(token, state);
    return { ok: true, name, from: this.nameOf(this.config.me), circle: state.circle.name, people: this.members.map((member) => member.name) };
  }

  /** The invited person said yes. The host made their page; an invitation works once. */
  admit({ token, name, url, publicKey }, state) {
    const invite = this.invited(token, state);
    if (this.members.some((member) => member.name.toLowerCase() === name.toLowerCase())) throw new Refusal(409, `There is already a ${name} here. Add an initial.`);
    const member = { id: Home.idFor(name, this.members), name, url, publicKey };
    state.invites = state.invites.filter((item) => item !== invite);
    for (const other of this.members) if (other.id !== this.config.me) this.post(other.id, "member", member);
    this.members.push(member);
    this.tell(state, `${name} joined.`);
    return { me: member.id, circle: structuredClone(state.circle), ledger: structuredClone(state.ledger) };
  }

  /** The one who started the circle says who joined. Nobody else's word counts for that. */
  meet(member, from, state) {
    if (from !== state.circle?.creator || this.member(member.id) || this.members.length >= MOST_PEOPLE) return;
    this.members.push(member);
    this.tell(state, `${member.name} joined.`);
  }

  // --- The owner's calendar ----------------------------------------------------

  /**
   * Everything on the owner's calendar: events made here and those read from linked
   * calendars. A linked calendar cannot be changed from here, so a move the owner agreed
   * to is kept beside it until that calendar shows a new time itself.
   */
  events(state) {
    const all = [...state.events];
    for (const calendar of state.calendars) for (const event of calendar.events) {
      if (all.some((other) => other.title === event.title && other.start === event.start)) continue;
      const move = state.moved[event.id];
      const level = state.levels[event.uid] ?? (event.allDay && !event.blocks ? rules.LEVEL.OPEN : rules.LEVEL.FIXED);
      all.push({ ...event, ...(move?.from === event.start ? { start: move.start, end: move.end } : {}), level, sorted: Object.hasOwn(state.levels, event.uid), calendar: calendar.name });
    }
    return all;
  }

  move(state, moves) {
    const before = this.events(state);
    state.events = rules.applyMoves(state.events, moves);
    for (const { id, start, end } of moves) {
      if (state.events.some((event) => event.id === id)) continue;
      const event = before.find((item) => item.id === id);
      state.moved[id] = { from: state.moved[id]?.from ?? event.start, start, end };
    }
  }

  addEvent(body, state) {
    const event = { id: crypto.randomUUID(), title: plainText(body.title, 120), start: time(body.start), end: time(body.end), level: whole(body.level ?? rules.LEVEL.FIXED, 0, 3, "The level") };
    if (event.end <= event.start) throw new Refusal(400, "The end must come after the start.");
    state.events.push(event);
    return { ok: true, id: event.id };
  }

  removeEvent(body, state) {
    const event = state.events.find((item) => item.id === body.id);
    if (!event) throw new Refusal(404, "Remove that one in the calendar it came from.");
    if (event.ask) throw new Refusal(409, "Others count on this one. Say you can't make it instead.");
    state.events = state.events.filter((item) => item !== event);
    return { ok: true };
  }

  setLevel(body, state) {
    const event = this.events(state).find((item) => item.id === body.id);
    if (!event) throw new Refusal(404, "I can't find that event.");
    const level = whole(body.level, 0, 3, "The level");
    const own = state.events.find((item) => item.id === event.id);
    if (own) own.level = level; else state.levels[event.uid] = level;
    return { ok: true };
  }

  /** The owner has moved it in their own calendar app, so stop reminding them. */
  markMoved(body, state) {
    if (!Object.hasOwn(state.moved, String(body.id))) throw new Refusal(404, "That one is not waiting.");
    state.moved[body.id].told = true;
    return { ok: true };
  }

  async linkCalendar(body, state) {
    const link = readLink(body.url);
    if (!link) throw new Refusal(400, "That is not a Google, iCloud or Outlook calendar link. Check the steps and copy it again.");
    if (state.calendars.length >= 8) throw new Refusal(409, "Eight calendars is the most.");
    const calendar = { id: crypto.randomUUID(), kind: "link", ...link, events: [] };
    await this.fetchInto(calendar);
    if (calendar.problem) throw new Refusal(502, calendar.problem);
    state.calendars = [...state.calendars.filter((item) => item.url !== link.url), calendar];
    return { ok: true, name: calendar.name, events: calendar.events.length };
  }

  addFile(body, state) {
    if (state.calendars.length >= 8) throw new Refusal(409, "Eight calendars is the most.");
    const events = this.read(String(body.text || ""));
    state.calendars.push({ id: crypto.randomUUID(), kind: "file", provider: "file", name: plainText(body.name, 40), events, syncedAt: this.now });
    return { ok: true, events: events.length };
  }

  removeCalendar(body, state) {
    state.calendars = state.calendars.filter((calendar) => calendar.id !== body.id);
    return { ok: true };
  }

  read(text) {
    try { return readCalendar(text, this.zone, this.now - rules.DAY, this.now + AHEAD); } catch (error) { throw new Refusal(400, error.message); }
  }

  async fetchInto(calendar) {
    try {
      calendar.events = this.read(await fetchCalendar(calendar.url, this.config.fetcher));
      calendar.problem = null;
    } catch (error) {
      // Keep the last good copy, and say so on the page.
      calendar.problem = error instanceof Refusal || /calendar/i.test(error.message) ? error.message : "The calendar did not answer.";
    }
    calendar.syncedAt = this.now;
  }

  /** Read linked calendars again when their copy is old. The slow part holds no lock. */
  async sync() {
    const state = await this.load();
    const old = state.calendars.filter((calendar) => calendar.kind === "link" && this.now - calendar.syncedAt >= SYNC_AFTER).map((calendar) => ({ ...calendar }));
    if (!old.length) return;
    await Promise.all(old.map((calendar) => this.fetchInto(calendar)));
    await this.locked((latest) => {
      latest.calendars = latest.calendars.map((calendar) => old.find((item) => item.id === calendar.id) || calendar);
      for (const [id, move] of Object.entries(latest.moved)) {
        const event = latest.calendars.flatMap((calendar) => calendar.events).find((item) => item.id === id);
        if (!event || event.start !== move.from) delete latest.moved[id];
      }
    });
  }

  // --- The owner asks -------------------------------------------------------

  /** Start a question. kind "turn" has one slot, kind "meeting" has many to choose from. */
  async ask(body, state) {
    const kind = body.kind === "meeting" ? "meeting" : "turn";
    const tasks = [...new Set(state.ledger.map((turn) => turn.task).filter(Boolean))];
    const label = kind === "turn" ? rules.sameTask(plainText(body.label, 60), tasks) : plainText(body.label, 60);
    const people = [...new Set(body.people?.length ? body.people : this.members.map((member) => member.id))];
    if (people.some((id) => !this.member(id))) throw new Refusal(400, "Someone there is not in this circle.");
    if (!people.includes(this.config.me)) people.push(this.config.me);
    // Whoever has already said no to this very time is not asked about it again.
    const before = Object.values(state.asks).filter((ask) => ask.kind === kind && ask.label === label && ask.declined.length);
    let slots, lookedAt, declined = [];
    if (kind === "turn") {
      const slot = { start: time(body.start), end: time(body.end) };
      if (slot.end <= slot.start || slot.end - slot.start > rules.DAY) throw new Refusal(400, "The end must come after the start.");
      if (slot.end - slot.start < SHORTEST) throw new Refusal(400, `Give it ${SHORTEST} minutes or more.`);
      if (slot.start <= this.now) return this.past();
      slots = [slot];
      declined = [...new Set(before.filter((ask) => ask.slots[0].start === slot.start).flatMap((ask) => ask.declined))];
    } else {
      // Days named one by one stand alone: a first day that disagrees with them is ignored.
      const named = (body.onlyDays || []).map((day) => time(`${day}T00:00`));
      const first = named.length ? 0 : time(`${body.firstDay}T00:00`);
      const days = named.length ? [...new Set(named)].sort((a, b) => a - b).slice(0, 7)
        : Array.from({ length: whole(body.days ?? 1, 1, 7, "Days") }, (_, i) => first + i * rules.DAY);
      if (days.at(-1) + rules.DAY <= this.now) return this.past();
      lookedAt = days.map((day) => words(day, { weekday: "long", month: "long", day: "numeric" }));
      const hours = {
        from: whole(body.fromHour ?? 9, 0, 23, "The first hour") * 60,
        to: whole(body.toHour ?? 21, 1, 24, "The last hour") * 60,
        length: whole(body.minutes ?? 60, 15, 480, "The length"),
      };
      slots = days.flatMap((firstDay) => rules.candidateSlots({ firstDay, days: 1, ...hours }, this.now));
      // Only times the asker can use are worth asking the others about.
      slots = slots.filter((slot) => rules.look(this.events(state), slot, this.now, body).status !== rules.NO && !before.some((ask) => ask.choice?.start === slot.start)).slice(0, MOST_TIMES);
    }
    if (!slots.length) return { ok: false, reason: "You have no time for it yourself in those days.", lookedAt };
    const { id, pass } = await this.question(state, { kind, label, people, slots, declined, important: body.important === true });
    return { ok: true, askId: id, asking: people.filter((person) => person !== this.config.me).map((person) => this.nameOf(person)), times: slots.length, lookedAt, ...(kind === "turn" ? { task: label, ...(tasks.length && !tasks.includes(label) ? { newTask: true, knownTasks: tasks.slice(-10) } : {}) } : {}), pass };
  }

  past() {
    const today = rules.toLocal(this.now);
    return { ok: false, reason: `That time has passed. Now it is ${new Date(`${today}:00Z`).toLocaleDateString("en-US", { weekday: "long", timeZone: "UTC" })}, ${today.replace("T", " ")}.` };
  }

  async question(state, question) {
    const id = crypto.randomUUID();
    state.asks[id] = { id, at: this.now, declined: [], ...question, answers: {}, stage: "asking" };
    for (const old of Object.values(state.asks).sort((a, b) => b.at - a.at).slice(60)) delete state.asks[old.id];
    const { kind, slots, important, people } = question;
    return { id, pass: await this.sealFor("pass", { id, kind, slots, important, people }, PASS_MINUTES) };
  }

  /** Read the sealed answers and let the rules choose. The model has no say in it. */
  async decide(body, state) {
    const ask = this.asked(state, body.askId);
    if (!["asking", "decided", "declined"].includes(ask.stage)) throw new Refusal(409, "That one is already under way.");
    for (const note of (body.answers || []).slice(0, 20)) {
      const answer = await this.open("answer", note);
      if (answer && answer.id === ask.id && ask.people.includes(answer.from) && answer.statuses.length === ask.slots.length) ask.answers[answer.from] = answer.statuses;
    }
    ask.answers[this.config.me] = ask.slots.map((slot) => rules.look(this.events(state), slot, this.now, ask).status);
    const quiet = ask.people.filter((person) => !ask.answers[person]);
    const silent = quiet.map((person) => this.nameOf(person));
    if (body.without === true && ask.kind === "meeting" && ask.people.length - quiet.length > 1) ask.people = ask.people.filter((person) => !quiet.includes(person));
    const reply = { ok: true, askId: ask.id, about: ask.label, noAnswerFrom: silent };
    if (ask.kind === "turn") {
      const able = Object.fromEntries(Object.entries(ask.answers).filter(([person]) => !ask.declined.includes(person)).map(([person, statuses]) => [person, statuses[0]]));
      const order = rules.whoseTurn(able, state.ledger, ask.label);
      const [pick] = order;
      if (!pick) return { ...reply, ok: false, canAskAgain: !ask.important, reason: this.nobody(ask) };
      ask.stage = "decided";
      ask.options = [{ ...ask.slots[0], people: [pick.person] }];
      return { ...reply, person: this.member(pick.person).name, isYou: pick.person === this.config.me, turns: ask.people.map((person) => ({ name: this.nameOf(person), count: state.ledger.filter((turn) => turn.task === ask.label && turn.person === person).length })), somethingMoves: pick.status === rules.MOVABLE, ...show(ask.slots[0]), when: inWords(ask.slots[0]) };
    }
    if (ask.people.some((person) => !ask.answers[person])) return { ...reply, ok: false, canGoOn: ask.people.length - quiet.length > 1, reason: `No answer yet from ${silent.join(", ")}.` };
    const gaveWay = state.ledger.filter((entry) => entry.gaveWay).map((entry) => entry.person);
    const options = rules.bestTimes(ask.slots, ask.answers, gaveWay);
    if (!options.length) return { ...reply, ok: false, canAskAgain: !ask.important, reason: this.nobody(ask) };
    ask.stage = "decided";
    ask.options = options.map((option) => ({ ...option, people: ask.people }));
    return { ...reply, options: options.map((option, i) => ({ option: i + 1, ...show(option), when: inWords(option), movesSomethingFor: option.moving.map((person) => this.nameOf(person)) })) };
  }

  nobody(ask) {
    // Without this line, asking again about a refused time looks as if everyone were busy. "Asked", not "said no": some only never replied.
    if (ask.kind === "turn" && ask.declined.length) return `You already asked ${ask.declined.map((person) => person === this.config.me ? "yourself" : this.nameOf(person)).join(" and ")} about this time, and nobody else can take it${ask.important ? ", even if important things move" : " as things stand"}. Try another time.`;
    if (ask.kind === "turn") return ask.important ? "Nobody can take it, even if important things move. Try another time." : "Nobody can take it as things stand. You can ask again and say this matters more, so important things may move too.";
    return ask.important ? "No time works, even if important things move. Try another day." : "No time works as things stand. You can ask again and say this matters more, so important things may move too.";
  }

  /** The owner has confirmed: ask each person involved. Nothing has moved yet. */
  async sendRequests(body, state, askSelf = false) {
    const ask = this.asked(state, body.askId);
    const choice = ask.options?.[(body.option ?? 1) - 1];
    if (ask.stage !== "decided" || !choice) throw new Refusal(409, "There is nothing to send for that yet.");
    ask.stage = "waiting";
    ask.choice = choice;
    ask.replies = {};
    if (!askSelf && choice.people.includes(this.config.me)) ask.replies[this.config.me] = { yes: true };
    for (const person of choice.people) {
      if (!ask.replies[person]) await this.post(person, "request", { id: ask.id, kind: ask.kind, label: ask.label, important: ask.important, start: choice.start, end: choice.end });
    }
    await this.settleIfReady(ask, state);
    return { ok: true, askId: ask.id, stage: ask.stage, label: ask.label, when: inWords(choice), waitingFor: this.waitingFor(ask) };
  }

  waitingFor(ask) { return ask.stage === "waiting" ? ask.choice.people.filter((person) => !ask.replies[person]).map((person) => this.nameOf(person)) : []; }

  status(body, state) {
    const ask = this.asked(state, body.askId);
    return { ok: true, askId: ask.id, label: ask.label, kind: ask.kind, stage: ask.stage, ...(ask.nobody ? { nobody: true, canAskAgain: !ask.important } : {}), ...(ask.options && !ask.choice ? { options: ask.options.map((option) => ({ ...show(option), people: option.people.filter((person) => person !== this.config.me).map((person) => this.nameOf(person)) })) } : {}), ...(ask.choice ? { ...show(ask.choice), when: inWords(ask.choice), people: ask.choice.people.map((person) => this.nameOf(person)), waitingFor: this.waitingFor(ask) } : {}), declinedBy: ask.declined.filter((person) => !ask.late?.includes(person)).map((person) => this.nameOf(person)), noReplyFrom: (ask.late || []).map((person) => this.nameOf(person)) };
  }

  /** One question by its id, or the owner's latest: a model copies long ids badly. */
  asked(state, id) {
    if (id === undefined) {
      id = Object.values(state.asks).findLast((ask) => !ask.stepIn)?.id;
      while (state.asks[id]?.replacedBy) id = state.asks[id].replacedBy;
    }
    if (typeof id !== "string" || !Object.hasOwn(state.asks, id)) throw new Refusal(404, "I have no such question.");
    return state.asks[id];
  }

  // --- Someone else's agent asks ---------------------------------------------

  /** Tell a member's agent, for each time: free, movable or no. Never what, or why. */
  async answer(body, state) {
    const pass = await this.open("pass", body.pass);
    if (!pass || !pass.people.includes(this.config.me)) throw new Refusal(403, "Only agents of this circle can ask here.");
    // An honest page never asks for more than this; a changed one could read a whole calendar.
    const fair = Array.isArray(pass.slots) && pass.slots.length > 0 && pass.slots.length <= MOST_TIMES
      && pass.slots.every((slot) => Number.isInteger(slot?.start) && Number.isInteger(slot.end) && slot.end - slot.start >= SHORTEST && slot.end - slot.start <= rules.DAY);
    if (!fair) throw new Refusal(400, "I can't answer about those times.");
    const today = Math.floor(this.now / rules.DAY);
    const seen = state.passes.day === today ? state.passes : (state.passes = { day: today, from: {} });
    const mine = seen.from[pass.from] ||= [];
    // Counted by its signature: the same question again is one question, a changed one is not.
    const mark = body.pass.slice(-24);
    if (!mine.includes(mark)) {
      if (mine.length >= (this.circle.sample ? SAMPLE_PASSES : PASSES_PER_DAY)) throw new Refusal(429, "Too many questions today.");
      mine.push(mark);
      this.tell(state, `${this.nameOf(pass.from)}'s agent asked if you are free ${pass.kind === "turn" ? `on ${rules.toLocal(pass.slots[0].start).replace("T", " at ")}` : "for a meeting"}. It heard only yes, maybe or no.`);
    }
    const statuses = pass.slots.map((slot) => rules.look(this.events(state), slot, this.now, pass).status);
    const works = statuses.filter((status) => status !== rules.NO).length;
    const name = this.nameOf(this.config.me);
    const words = { [rules.FREE]: `${name} is free.`, [rules.MOVABLE]: `${name} can, if something moves.`, [rules.NO]: `${name} is not available.` };
    return {
      ok: true,
      status: pass.kind === "turn" ? statuses[0] : works ? rules.FREE : rules.NO,
      summary: pass.kind === "turn" ? words[statuses[0]] : `${works} of ${statuses.length} times could work for ${name}.`,
      sealed: await this.sealFor("answer", { id: pass.id, statuses }, PASS_MINUTES),
    };
  }

  // --- The owner is asked -----------------------------------------------------

  /** The owner's own view: the calendar, what waits for them, and whose turn is next. */
  mine(body, state) {
    const events = this.events(state).sort((a, b) => a.start - b.start);
    const requests = Object.values(state.inbox).filter((request) => request.stage === "pending" && request.start > this.now).map((request) => {
      const { status, moves } = rules.look(events, request, this.now, request);
      return {
        id: request.id, from: this.nameOf(request.from), fromYou: request.from === this.config.me, kind: request.kind, label: request.label, ...show(request), possible: status !== rules.NO,
        moves: moves.map((move) => { const event = events.find((item) => item.id === move.id); return { title: event.title, allDay: event.allDay === true, from: rules.toLocal(event.start), to: rules.toLocal(move.start) }; }),
      };
    });
    const toMove = Object.entries(state.moved).filter(([, move]) => !move.told).flatMap(([id, move]) => {
      const event = events.find((item) => item.id === id);
      return event ? [{ id, title: event.title, calendar: event.calendar, ...show(move), google: toGoogle({ id, title: event.title, ...move }, this.zone) }] : [];
    });
    const tasks = [...new Set(state.ledger.map((turn) => turn.task).filter(Boolean))].map((task) => {
      const everyone = Object.fromEntries(this.members.map((member) => [member.id, rules.FREE]));
      const order = rules.whoseTurn(everyone, state.ledger, task);
      return { task, next: this.nameOf(order[0].person), turns: order.map(({ person, count }) => ({ name: this.nameOf(person), count })) };
    });
    return {
      ok: true, now: rules.toLocal(this.now), me: this.nameOf(this.config.me), requests, toMove, tasks, news: state.news.map((item) => ({ at: rules.toLocal(item.at), text: item.text })),
      asks: Object.values(state.asks).filter((ask) => ["waiting", "settled", "declined", "reopened"].includes(ask.stage) && ask.slots.at(-1).end > this.now).map((ask) => this.status({ askId: ask.id }, state)),
      events: events.filter((event) => event.end > this.now && event.start < this.now + 14 * rules.DAY).map((event) => ({
        id: event.id, title: event.title, level: event.level, allDay: event.allDay === true, calendar: event.calendar || null, sorted: event.sorted !== false, agreed: !!event.ask, ...show(event), locked: rules.isLocked(event, this.now),
        ...(event.ask ? { google: toGoogle(event, this.zone), ics: toIcs(event, this.zone) } : {}),
      })),
      circle: {
        name: this.circle.name || null, members: this.members.map((member) => ({ id: member.id, name: member.name })),
        sample: this.circle.sample || null,
        canInvite: !this.circle.sample && state.circle?.creator === this.config.me && this.members.length + this.openInvites(state).length < MOST_PEOPLE,
        invites: this.openInvites(state).map(({ id, name, token }) => ({ id, name, link: this.config.inviteLink(token) })),
      },
      calendars: state.calendars.map(({ id, name, kind, provider, events: list, syncedAt, problem }) => ({ id, name, kind, provider, events: list.length, syncedAt: rules.toLocal(syncedAt), problem: problem || null })),
    };
  }

  async reply(body, state) {
    const request = Object.hasOwn(state.inbox, String(body.id)) ? state.inbox[body.id] : null;
    if (!request || request.stage !== "pending") throw new Refusal(404, "That request is no longer open.");
    const yes = body.yes === true;
    if (yes && rules.look(this.events(state), request, this.now, request).status === rules.NO) throw new Refusal(409, "That time no longer works for you.");
    request.stage = yes ? "accepted" : "declined";
    await this.post(request.from, "reply", { id: request.id, yes });
    return { ok: true, stage: request.stage };
  }

  /** The owner can't keep something agreed. Only they can say so, at any hour. */
  async cant(body, state) {
    const event = state.events.find((item) => item.id === body.id && item.ask);
    if (!event) throw new Refusal(404, "That is not something you agreed to here.");
    state.events = state.events.filter((item) => item !== event);
    for (const member of this.members) await this.post(member.id, "released", { id: event.ask });
    return { ok: true };
  }

  /** Take a request back from everyone who has it. Whoever had said yes hears too. */
  async takeBack(ask) {
    for (const person of ask.choice.people) if (person !== this.config.me) await this.post(person, "withdrawn", { id: ask.id });
  }

  /** They said no, or are taking too long: the owner has the next person asked instead. */
  async next(body, state) {
    const ask = this.asked(state, body.askId);
    if (ask.kind !== "turn" || !["waiting", "declined"].includes(ask.stage)) throw new Refusal(409, "There is nobody else to ask for that.");
    if (ask.stage === "waiting") {
      await this.takeBack(ask);
      // They are passed over, but they did not say no, and nobody is told they did.
      const late = ask.choice.people.filter((person) => !ask.replies[person]);
      ask.declined.push(...late);
      ask.late = [...(ask.late || []), ...late];
    }
    ask.stage = "replaced";
    this.after.push(() => this.replace(ask.id, body.important === true));
    return { ok: true };
  }

  async callOff(body, state) {
    const ask = this.asked(state, body.askId);
    if (ask.stage !== "waiting") throw new Refusal(409, "That one is not waiting for anyone.");
    await this.takeBack(ask);
    ask.stage = "off";
    return { ok: true };
  }

  /** The one who asked no longer needs this. It may arrive before the request itself. */
  withdrawn(id, from, state) {
    const request = state.inbox[id];
    if (!request) { state.inbox[id] = { id, from, stage: "closed" }; return; }
    if (request.from !== from || !["pending", "accepted"].includes(request.stage)) return;
    request.stage = "closed";
    this.tell(state, `${this.nameOf(from)} no longer needs an answer: ${request.label}.`);
  }

  /** Someone let go of `id`. Undo it everywhere; the one who asked looks for another. */
  async released(state, id, from) {
    const ask = state.asks[id];
    const request = state.inbox[id];
    const turn = state.ledger.find((entry) => entry.id === id && entry.task);
    if (turn && turn.person !== from) return;
    state.ledger = state.ledger.filter((entry) => entry.id !== id);
    state.events = state.events.filter((event) => event.ask !== id);
    if (request) request.stage = "closed";
    const label = ask?.label || request?.label || turn?.task;
    if (label && from !== this.config.me) this.tell(state, `${this.nameOf(from)} can't make it: ${label}.`);
    if (ask?.stage !== "settled") return;
    ask.stage = "reopened";
    ask.declined.push(from);
    if (ask.kind === "turn") this.after.push(() => this.replace(id));
  }

  /**
   * Find who can step in, at once and without waiting for a browser. It uses the same
   * sealed questions and the same rules, and whoever it finds still has to say yes.
   */
  async replace(oldId, important = false) {
    const question = await this.locked(async (state) => {
      const { kind, label, people, slots, declined, late = [] } = state.asks[oldId];
      state.asks[oldId].stage = "replaced";
      const question = await this.question(state, { kind, label, people, slots, important, stepIn: true, declined: [...declined], late: [...late] });
      state.asks[oldId].replacedBy = question.id;
      return question;
    });
    const others = this.members.filter((member) => member.id !== this.config.me);
    const answers = await Promise.all(others.map(async (member) => {
      try { return (await this.config.send(`${member.url}/api/answer`, { pass: question.pass })).sealed; } catch { return null; }
    }));
    await this.locked(async (state) => {
      const found = await this.decide({ askId: question.id, answers: answers.filter(Boolean) }, state);
      const ask = state.asks[question.id];
      if (!found.ok) { ask.stage = "declined"; ask.nobody = true; ask.choice = { ...ask.slots[0], people: [] }; this.tell(state, `Nobody else can: ${ask.label}.`); return; }
      this.tell(state, `Asked ${found.person} to step in: ${ask.label}.`);
      await this.sendRequests({ askId: question.id }, state, true);
    });
  }

  // --- Notes between servers ----------------------------------------------------

  async receive(body, state) {
    const note = await this.open("note", body.note);
    if (!note || note.to !== this.config.me) throw new Refusal(403, "Only this circle's servers can write here.");
    if (state.notes[note.noteId]) return { ok: true };
    state.notes[note.noteId] = this.now;
    for (const [id, when] of Object.entries(state.notes)) if (when + 2 * NOTE_MINUTES < this.now) delete state.notes[id];
    const data = note.data;
    if (note.type === "request" && !state.inbox[data.id]) state.inbox[data.id] = { ...data, from: note.from, stage: "pending" };
    if (note.type === "reply") {
      const ask = state.asks[data.id];
      if (ask?.stage === "waiting" && ask.choice.people.includes(note.from) && !ask.replies[note.from]) {
        ask.replies[note.from] = { yes: data.yes };
        await this.settleIfReady(ask, state);
      }
    }
    if (note.type === "withdrawn") this.withdrawn(data.id, note.from, state);
    if (note.type === "member") this.meet(data, note.from, state);
    if (note.type === "settled") this.settle(data, note.from, state);
    if (note.type === "released") await this.released(state, data.id, note.from);
    return { ok: true };
  }

  /** When everyone has said yes, tell the whole circle. One no ends it, and nothing moved. */
  async settleIfReady(ask, state) {
    const no = Object.keys(ask.replies).filter((person) => !ask.replies[person].yes);
    if (no.length) {
      ask.stage = "declined";
      ask.declined.push(...no);
    } else if (ask.choice.people.every((person) => ask.replies[person])) {
      ask.stage = "settled";
    } else return;
    const agreed = ask.stage === "settled";
    const moving = agreed ? ask.choice.people.filter((person) => ask.answers[person]?.[ask.slots.findIndex((slot) => slot.start === ask.choice.start)] === rules.MOVABLE) : [];
    const outcome = { id: ask.id, agreed, kind: ask.kind, label: ask.label, important: ask.important, start: ask.choice.start, end: ask.choice.end, people: ask.choice.people, moving };
    this.settle(outcome, this.config.me, state);
    for (const member of this.members) if (member.id !== this.config.me) await this.post(member.id, "settled", outcome);
  }

  /** Write the outcome: only here do the owner's own events move, and only after a yes. */
  settle(outcome, from, state) {
    if (state.ledger.some((entry) => entry.id === outcome.id) || state.events.some((event) => event.ask === outcome.id)) return;
    const request = state.inbox[outcome.id];
    if (request && request.from !== from) return;
    if (!outcome.agreed) { if (request) request.stage = "closed"; return; }
    // Nothing is written in the owner's name but what the owner said yes to, word for word.
    const accepted = from === this.config.me || (request?.stage === "accepted" && ["kind", "label", "start", "end", "important"].every((key) => request[key] === outcome[key]));
    if (outcome.people.includes(this.config.me) && !accepted) return;
    if (outcome.people.includes(this.config.me)) {
      const { status, moves } = rules.look(this.events(state), outcome, this.now, outcome);
      if (status !== rules.NO) this.move(state, moves);
      state.events.push({ id: outcome.id, ask: outcome.id, title: outcome.label, start: outcome.start, end: outcome.end, level: outcome.kind === "turn" ? rules.LEVEL.FIXED : rules.LEVEL.IMPORTANT });
      if (request) request.stage = "settled";
    }
    if (outcome.kind === "turn") for (const person of outcome.people) state.ledger.push({ id: outcome.id, task: outcome.label, person, at: outcome.start });
    const names = outcome.people.map((person) => this.nameOf(person)).join(", ");
    this.tell(state, outcome.kind === "turn" ? `${names}: "I've got it." ${outcome.label}.` : `It's set: ${outcome.label}, with ${names}.`);
    for (const person of outcome.moving) if (outcome.people.includes(person)) state.ledger.push({ id: outcome.id, gaveWay: true, person, at: outcome.start });
  }

  // --- Sending --------------------------------------------------------------------

  // Notes wait in the state until they are delivered, so one server being away for a
  // while loses nothing.
  outbox = [];
  after = [];

  async post(to, type, data) {
    this.outbox.push({ to, type, data, noteId: crypto.randomUUID(), tried: null });
  }

  async flush() {
    const due = await this.locked((state) => {
      const waiting = [...state.outbox, ...this.outbox.splice(0)];
      const ready = waiting.filter((item) => item.tried === null || this.now - item.tried >= RETRY_AFTER);
      state.outbox = waiting.filter((item) => !ready.includes(item));
      return ready;
    });
    const failed = [];
    for (const item of due) {
      const { to, type, data, noteId } = item;
      try {
        const reply = await this.config.send(`${this.member(to).url}/api/note`, { note: await this.sealFor("note", { noteId, to, type, data }, NOTE_MINUTES) });
        if (reply?.ok !== true) throw new Error("Not taken.");
      } catch { failed.push({ ...item, tried: this.now }); }
    }
    if (failed.length) await this.locked((state) => { state.outbox.push(...failed); });
    const jobs = this.after.splice(0);
    for (const job of jobs) await job();
    if (jobs.length || this.outbox.length) await this.flush();
  }
}

export const emptyState = (events = [], ledger = [], circle = null) => ({ circle, invites: [], events, ledger, asks: {}, inbox: {}, passes: { day: 0, from: {} }, notes: {}, outbox: [], calendars: [], levels: {}, moved: {}, news: [] });
