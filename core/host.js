// The place where new circles live. It gives each person a page of their own, in a folder
// nobody can guess, with its own server (Home), its own signing key and its own calendar.
//
// The ready stories have addresses anyone can open, such as /grandpa/emma/. The page is the
// same for everybody; what is on it belongs to one visit. Each visitor gets a circle of
// their own, with one key for all its people, and nobody sees what another visitor does.
//
// It is written against fetch's Request and Response, like Home. The config supplies:
//   base           this site's address, such as https://example.com
//   clock()        minutes since 1970, UTC
//   store          async get(id) and put(id, record): one record per person
//   asset(path)    a file of site/ or start/ as a Response, or null
//   shard          12 hex digits that every id made here starts with, so a circle stays together
//   version        shown at the foot of the front page
//   llm            {base_url, mock, publisher_funded}: where the agents' model is
//   fetcher, send  for calendar links, and for people who live on another site

import { Home, MOST_PEOPLE, Refusal, emptyState, personName, plainText } from "./home.js";
import { newKeys, peek } from "./seal.js";
import { toCircle } from "./calendars.js";
import { DAY, toLocal } from "./rules.js";
import { STORIES } from "./stories.js";
import { personFiles, publicFile } from "./person-files.js";
import { fairFiles } from "./fair-files.js";

const MAX_BODY = 4_000;
const SAMPLE_DAYS = 2;
const gone = () => new Response('<!doctype html><html lang="en"><meta name="viewport" content="width=device-width"><title>Who &amp; When</title><link rel="stylesheet" href="/style.css"><main class="begin"><h1>Who &amp; When</h1><p class="lead">This page is not here.</p><a class="button go" href="/">Go to the start</a></main></html>', { status: 404, headers: { "Content-Type": "text/html; charset=utf-8" } });
const random = (bytes) => [...crypto.getRandomValues(new Uint8Array(bytes))].map((byte) => byte.toString(16).padStart(2, "0")).join("");

const timeZone = (value) => {
  try { return new Intl.DateTimeFormat("en-US", { timeZone: String(value) }).resolvedOptions().timeZone; } catch { throw new Refusal(400, "I don't know that time zone."); }
};

export class Host {
  constructor(config) {
    this.config = config;
    this.homes = new Map();
  }

  url(id) { return `${this.config.base}/p/${id}`; }

  /** The people of a story and their addresses, or null when there is no such story. */
  cast(story) {
    if (!Object.hasOwn(STORIES, String(story))) return null;
    return STORIES[story](0).people.map((name) => { const id = Home.idFor(name, []); return { id, name, url: `${this.config.base}/${story}/${id}` }; });
  }

  /** The running server of one person, or null. One instance each, so its lock holds. */
  home(id) {
    if (!/^[0-9a-f]{24}(\.[a-z]+)?$/.test(id)) return null;
    if (!this.homes.has(id)) {
      const opening = this.open(id);
      this.homes.set(id, opening);
      opening.then((home) => { if (!home) this.homes.delete(id); }, () => this.homes.delete(id));
    }
    return this.homes.get(id);
  }

  async open(id) {
    const { store, clock, fetcher } = this.config;
    const record = await store.get(id);
    if (!record) return null;
    return new Home({
      me: record.me, secret: record.secret, ownerKey: record.ownerKey, visit: record.visit, fetcher,
      now: () => toCircle(clock(), record.timeZone),
      inviteLink: (token) => `${this.config.base}/join#invite=${id}.${token}`,
      send: (url, body) => this.send(url, body),
    }, { get: async () => (await store.get(id)).state, put: async (state) => store.put(id, { ...record, state }) });
  }

  /** People on this site are reached directly, others over the network. */
  async send(url, body) {
    const inside = url.startsWith(`${this.config.base}/`) ? url.slice(this.config.base.length) : null;
    if (!inside) return this.config.send(url, body);
    return (await this.handle(new Request(url, { method: "POST", body: JSON.stringify(body) }))).json();
  }

  async handle(request) {
    const { pathname } = new URL(request.url);
    try {
      const person = /^\/p\/([0-9a-f]{24})(\/.*)?$/.exec(pathname);
      if (person) return await this.page(person[1], person[2], request);
      const [, story, who, rest] = /^\/([a-z]+)\/([a-z]+)(\/.*)?$/.exec(pathname) || [];
      const cast = this.cast(story);
      if (cast?.some((member) => member.id === who)) return await this.scene(story, cast, who, rest, request);
      if (pathname === "/fair") return Response.redirect(`${this.config.base}/fair/`, 302);
      if (pathname.startsWith("/fair/")) return await this.fair(pathname.slice(6) || "index.html");
      if (pathname.startsWith("/start/")) return await this.start(pathname, request);
      if (pathname === "/" || pathname === "/join") return await this.front();
      const file = { "/start.js": "start/start.js", "/style.css": "site/style.css", "/icon.png": "site/icon.png", "/core/rules.js": "core/rules.js" }[pathname] || (/^\/pictures\/[a-z]+\.jpg$/.test(pathname) && `start${pathname}`);
      return (file && await this.config.asset(file)) || new Response("Not found", { status: 404 });
    } catch (error) {
      const known = error instanceof Refusal;
      if (!known) console.error(error);
      return Response.json({ ok: false, reason: known ? error.message : "Something went wrong here." }, { status: known ? error.status : 500 });
    }
  }

  /** The front page, with what only the running site knows: its address and its version. */
  async front() {
    const page = await this.config.asset("start/index.html");
    const text = (await page.text()).replaceAll("{{base}}", this.config.base).replaceAll("{{version}}", this.config.version || "dev");
    return publicFile("index.html", text);
  }

  /** A new person's id: the circle's part first, so that all its people live in one place. */
  newId() { return `${this.config.shard || random(6)}${random(6)}`; }

  async page(id, path, request) {
    const home = await this.home(id);
    if (!home) return gone();
    if (!path) return Response.redirect(`${this.url(id)}/`, 302);
    if (path.startsWith("/api/")) return home.handle(new Request(this.config.base + path + new URL(request.url).search, request));
    const { members, me, timeZone: zone } = await home.about();
    return this.file(path, { me, members, timeZone: zone });
  }

  /** One person's page in a story: open to all, over the calendars of this visit. */
  async scene(story, members, me, path, request) {
    if (!path) return Response.redirect(`${this.config.base}/${story}/${me}/`, 302);
    if (!path.startsWith("/api/")) return this.file(path, { me, members, story });
    const body = request.method === "POST" ? await request.text() : "";
    let sent;
    try { sent = JSON.parse(body); } catch { sent = null; }
    // The visitor's key names the visit. So does a note from someone in the same visit.
    const visit = request.headers.get("X-Owner-Key")?.split(".")[0] || peek(sent?.pass ?? sent?.note).visit;
    const home = await this.home(`${visit}.${me}`);
    const until = home && (await this.config.store.get(`${visit}.${me}`)).until;
    if (!home || until < this.config.clock()) throw new Refusal(401, "This story is over. Start it again.");
    return home.handle(new Request(this.config.base + path + new URL(request.url).search, { method: request.method, headers: request.headers, ...(request.method === "POST" ? { body } : {}) }));
  }

  async file(path, person) {
    const made = personFiles({ ...person, llm: this.config.llm })[path.slice(1)];
    if (made !== undefined) return publicFile(path.slice(1), made);
    return (await this.config.asset(`site${path.endsWith("/") ? `${path}index.html` : path}`)) || new Response("Not found", { status: 404 });
  }

  /** The fair turn site: its own page and agent files, and the rest from site/. */
  async fair(name) {
    const made = fairFiles({ llm: this.config.llm })[name];
    if (made !== undefined) return publicFile(name, made);
    const shared = /^(runtime\/|bridge\/action-bridge\.html$|style\.css$|assistant\.css$|icon\.png$)/.test(name);
    return (await this.config.asset(`${shared ? "site" : "fair"}/${name}`)) || new Response("Not found", { status: 404 });
  }

  async start(pathname, request) {
    if (request.method !== "POST") throw new Refusal(405, "Use POST.");
    const raw = await request.text();
    if (raw.length > MAX_BODY) throw new Refusal(413, "That is too long.");
    let body;
    try { body = JSON.parse(raw); } catch { throw new Refusal(400, "Not JSON."); }
    const door = { "/start/create": this.create, "/start/invitation": this.invitation, "/start/join": this.join, "/start/sample": this.sample }[pathname];
    if (!door) throw new Refusal(404, "Nothing here.");
    return Response.json(await door.call(this, body), { headers: { "Cache-Control": "no-store" } });
  }

  /** A first page and an invitation for each person named. The owner link is shown once. */
  async create(body) {
    const name = personName(body.name);
    const zone = timeZone(body.timeZone);
    const title = plainText(body.circle, 40);
    const names = (Array.isArray(body.people) ? body.people : []).filter((item) => String(item ?? "").trim()).map(personName);
    if (names.length > MOST_PEOPLE - 1) throw new Refusal(400, `A circle holds up to ${MOST_PEOPLE} people.`);
    if (new Set([name, ...names].map((item) => item.toLowerCase())).size !== names.length + 1) throw new Refusal(400, "Two people there have the same name. Add an initial.");
    const id = this.newId();
    const { secret, publicKey } = await newKeys();
    const me = Home.idFor(name, []);
    const circle = { name: title, timeZone: zone, creator: me, members: [{ id: me, name, url: this.url(id), publicKey }] };
    const link = await this.settle(id, { me, secret, timeZone: zone, state: emptyState([], [], circle) });
    const home = await this.home(id);
    for (const other of names) await home.locked((state) => home.invite({ name: other }, state));
    return { ok: true, link };
  }

  /** A visit to one of the ready stories: every person in it, each with their own server and keys. */
  async sample(body) {
    if (!Object.hasOwn(STORIES, String(body.story))) throw new Refusal(404, "I don't know that story.");
    const zone = timeZone(body.timeZone);
    const now = toCircle(this.config.clock(), zone);
    const { circle: name, hint, question, agreed, ledger, calendars } = STORIES[body.story](Math.floor(now / DAY));
    const visit = this.newId();
    const ownerKey = `${visit}.${random(24)}`;
    const made = await Promise.all(this.cast(body.story).map(async ({ id, name: person, url }) => ({ person, me: id, url, id: `${visit}.${id}`, ...(await newKeys()) })));
    const [first] = made;
    const { day, ...rest } = question || {};
    const turn = agreed && { id: crypto.randomUUID(), ...agreed };
    const circle = {
      name, timeZone: zone, creator: first.me, members: made.map((item) => ({ id: item.me, name: item.person, url: item.url, publicKey: item.publicKey })),
      sample: { hint, agreed: turn?.id, question: question ? { ...rest, day: toLocal(day * DAY).slice(0, 10) } : null, pages: made.map((item) => ({ name: item.person, link: `${item.url}/` })) },
    };
    for (const item of made) {
      const state = emptyState(structuredClone(calendars[item.me]), structuredClone(ledger), structuredClone(circle));
      if (turn) state.ledger.push({ id: turn.id, task: turn.label, person: first.me, at: turn.start });
      if (turn && item === first) {
        const slot = { start: turn.start, end: turn.end };
        state.events.push({ id: turn.id, ask: turn.id, title: turn.label, ...slot, level: 1 });
        state.asks[turn.id] = { id: turn.id, at: now, kind: "turn", label: turn.label, people: made.map((other) => other.me), slots: [slot], important: false, declined: [], answers: {}, replies: { [first.me]: { yes: true } }, choice: { ...slot, people: [first.me] }, stage: "settled" };
      }
      await this.config.store.put(item.id, { me: item.me, secret: item.secret, timeZone: zone, ownerKey, visit, until: this.config.clock() + SAMPLE_DAYS * DAY, state });
    }
    return { ok: true, key: ownerKey, link: `${first.url}/#owner=${ownerKey}` };
  }

  async settle(id, record) {
    const ownerKey = random(24);
    await this.config.store.put(id, { ...record, ownerKey });
    return `${this.url(id)}/#owner=${ownerKey}`;
  }

  async inviter(invite) {
    const [id, token, extra] = String(invite ?? "").split(".");
    const home = extra === undefined && token ? await this.home(id) : null;
    if (!home) throw new Refusal(404, "This invitation is no longer open. Ask for a new one.");
    return { home, token };
  }

  /** What the invited person sees before they decide. */
  async invitation(body) {
    const { home, token } = await this.inviter(body.invite);
    return home.locked((state) => home.invitation(token, state));
  }

  async join(body) {
    const { home, token } = await this.inviter(body.invite);
    const name = personName(body.name);
    const id = this.newId();
    const { secret, publicKey } = await newKeys();
    const { me, circle, ledger } = await home.locked((state) => home.admit({ token, name, url: this.url(id), publicKey }, state));
    const link = await this.settle(id, { me, secret, timeZone: circle.timeZone, state: emptyState([], ledger, circle) });
    await home.flush();
    return { ok: true, link };
  }
}
