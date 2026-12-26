// A whole circle in memory, for measuring: every person has their own home, and everything
// that crosses between homes is kept in `wire`. All people here are invented.
import { Home, emptyState } from "../core/home.js";
import { newKeys } from "../core/seal.js";

/** Repeatable random numbers, so anyone who runs this gets the same result. */
export function dice(seed) {
  const next = () => { seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  return { next, whole: (from, to) => from + Math.floor(next() * (to - from + 1)), pick: (list) => list[Math.floor(next() * list.length)] };
}

const keys = [];
export const NAMES = ["Alex", "Sam", "Olivia", "Noah", "Grace"];

/** `people` is one list of events per person. */
export async function makeCircle(people, { now, timeZone = "Asia/Riyadh", ledger = [] }) {
  while (keys.length < people.length) keys.push(await newKeys());
  const members = people.map((_, i) => ({ id: `p${i}`, name: NAMES[i], url: `https://p${i}.example`, publicKey: keys[i].publicKey }));
  const homes = {}, states = {}, wire = [];
  const call = async (id, path, body, headers) => {
    const response = await homes[id].handle(new Request(`https://${id}.example/api/${path}`, { method: "POST", body: typeof body === "string" ? body : JSON.stringify(body), headers }));
    return { status: response.status, ...(await response.json()) };
  };
  members.forEach(({ id }, i) => {
    states[id] = emptyState(structuredClone(people[i]), structuredClone(ledger));
    homes[id] = new Home({ me: id, secret: keys[i].secret, circle: { timeZone, members }, ownerKey: `key-${id}`, now: () => now,
      send: async (url, body) => { wire.push(body); const { hostname, pathname } = new URL(url); const reply = await call(hostname.split(".")[0], pathname.slice(5), body, {}); wire.push(reply); return reply; } },
    { get: async () => states[id], put: async (next) => { states[id] = next; } });
  });
  const circle = {
    members, homes, states, wire, secret: (id) => keys[Number(id.slice(1))].secret,
    get now() { return now; }, later: (minutes) => { now += minutes; },
    own: (id, path, body = {}) => call(id, path, body, { "X-Owner-Key": `key-${id}` }),
    guest: async (id, path, body = {}, headers = {}) => { const reply = await call(id, path, body, headers); wire.push(reply); return reply; },
    events: (id) => structuredClone(homes[id].events(states[id])),
    /** What crossed between homes, with the sealed notes opened. */
    said: () => JSON.stringify(wire).replace(/[\w-]{20,}(?=\.)/g, (part) => Buffer.from(part, "base64url").toString("utf8")),
    /** One question from start to decision, as the page does it. */
    async ask(asker, question) {
      const asked = await circle.own(asker, "ask", question);
      if (!asked.ok) return asked;
      const answers = [];
      for (const { id } of members) if (id !== asker) answers.push((await circle.guest(id, "answer", { pass: asked.pass })).sealed);
      return { ...(await circle.own(asker, "decide", { askId: asked.askId, answers: answers.filter(Boolean) })), askId: asked.askId, pass: asked.pass };
    },
  };
  return circle;
}
