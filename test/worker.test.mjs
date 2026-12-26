import test from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";

registerHooks({
  resolve: (name, context, next) => (name === "cloudflare:workers" ? { url: "data:text/javascript,export class DurableObject { constructor(ctx, env) { this.ctx = ctx; this.env = env; } }", shortCircuit: true } : next(name, context)),
});
const { default: worker, Circle } = await import("../host/worker.js");

/** One Durable Object's storage, which outlives the running object. */
function storage() {
  const values = new Map();
  let alarm = null, writes = 0;
  return {
    values, alarm: () => alarm, writes: () => writes,
    list: async ({ prefix }) => new Map([...values].filter(([key]) => key.startsWith(prefix)).sort()),
    put: async (items) => { writes++; for (const [key, value] of Object.entries(items)) values.set(key, value); },
    delete: async (keys) => { for (const key of keys) values.delete(key); },
    setAlarm: async (at) => { alarm = at; },
    deleteAll: async () => { values.clear(); },
  };
}

function site() {
  const stores = new Map();
  let running = new Map();
  const env = {
    STARTS: { limit: async () => ({ success: true }) },
    ASSETS: { fetch: async () => new Response("x") },
    CIRCLES: {
      idFromName: (name) => ({ name }),
      get: (id) => {
        if (!stores.has(id.name)) stores.set(id.name, storage());
        if (!running.has(id.name)) running.set(id.name, new Circle({ id, storage: stores.get(id.name) }, env));
        return running.get(id.name);
      },
    },
  };
  const send = async (path, body, key) => (await worker.fetch(new Request(`https://circles.example${path}`, { method: body ? "POST" : "GET", ...(body ? { body: JSON.stringify(body) } : {}), headers: key ? { "X-Owner-Key": key } : {} }), env)).json();
  return { stores, send, restart: () => { running = new Map(); }, object: (name) => env.CIRCLES.get({ name }) };
}

test("a circle outlives the program, its people stay in one place, and looking writes nothing", async () => {
  const net = site();
  const [url, key] = (await net.send("/start/create", { name: "Emma", circle: "Us", people: ["Jack"], timeZone: "UTC" })).link.split("/#owner=");
  const path = url.slice("https://circles.example".length);
  const { circle } = await net.send(`${path}/api/mine`, null, key);
  const joined = await net.send("/start/join", { invite: circle.invites[0].link.split("#invite=")[1], name: "Jack" });
  assert.ok(joined.ok);
  assert.equal(net.stores.size, 1);
  net.restart();
  const [store] = net.stores.values();
  const before = store.writes();
  assert.equal((await net.send(`${path}/api/mine`, null, key)).circle.members.length, 2);
  assert.equal(store.writes(), before);
  assert.ok(store.alarm() > Date.now() + 179 * 864e5);
});

test("long records are kept in pieces, and a shorter one leaves nothing behind", async () => {
  const net = site();
  const circle = net.object("a".repeat(12));
  const id = "a".repeat(24);
  await circle.put(id, { text: "é".repeat(1_200_000) });
  net.restart();
  const again = net.object("a".repeat(12));
  assert.equal((await again.get(id)).text.length, 1_200_000);
  await again.put(id, { text: "short" });
  net.restart();
  assert.deepEqual(await net.object("a".repeat(12)).get(id), { text: "short" });
  assert.equal(net.stores.get("a".repeat(12)).values.size, 1);
});

test("a visit is deleted when its two days are over", async () => {
  const net = site();
  const { key } = await net.send("/start/sample", { story: "grandpa", timeZone: "UTC" });
  assert.ok((await net.send("/grandpa/ryan/api/mine", null, key)).ok);
  const [[name, store]] = net.stores;
  assert.ok(Math.abs(store.alarm() - Date.now() - 2 * 864e5) < 120_000);
  await net.object(name).alarm();
  assert.equal(store.values.size, 0);
  assert.equal((await net.send("/grandpa/ryan/api/mine", null, key)).ok, false);
});
