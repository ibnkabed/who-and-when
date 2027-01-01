// The public site, on Cloudflare Workers. Each circle, and each visit to a story, lives in a
// Durable Object of its own: its calendars are in that object's storage and nowhere else.
// A circle is deleted when nobody has opened it for 180 days, and a visit after two days.
import { DurableObject } from "cloudflare:workers";
import { Host } from "../core/host.js";
import { peek } from "../core/seal.js";
import { publicFile } from "../core/person-files.js";

const PIECE = 500_000; // characters; one stored value holds up to 2 MB
const UNUSED = 180 * 24 * 60; // minutes
const minutes = () => Math.floor(Date.now() / 60000);
const newShard = () => [...crypto.getRandomValues(new Uint8Array(6))].map((byte) => byte.toString(16).padStart(2, "0")).join("");
const shardOf = (id) => /^[0-9a-f]{12}(?=[0-9a-f]{12}(\.|$))/.exec(String(id ?? ""))?.[0];

const settings = (env, base) => ({
  base, version: env.VERSION, clock: minutes,
  send: async () => { throw new Error("Everyone in a circle lives on this site."); },
  asset: async (name) => {
    const file = await env.ASSETS.fetch(`https://assets/${name}`);
    return file.ok ? publicFile(name.replace(/^(site|fair)\//, ""), file.body) : null;
  },
});

/** Which circle a request is about, or null when it is about none. */
async function circleOf(request, pathname) {
  if (pathname === "/start/create" || pathname === "/start/sample") return newShard();
  const page = /^\/p\/([0-9a-f]{24})(\/|$)/.exec(pathname);
  if (page) return shardOf(page[1]);
  const invited = pathname.startsWith("/start/");
  if (!invited && !/^\/[a-z]+\/[a-z]+\/api\//.test(pathname)) return null;
  const key = request.headers.get("X-Owner-Key");
  if (!invited && key) return shardOf(key);
  if (request.method !== "POST" || Number(request.headers.get("Content-Length")) > 50_000) return null;
  const body = await request.clone().json().catch(() => null);
  return shardOf(invited ? body?.invite : peek(body?.pass ?? body?.note).visit);
}

export default {
  async fetch(request, env) {
    const { pathname, origin } = new URL(request.url);
    if (pathname.startsWith("/start/") && request.method === "POST") {
      const { success } = await env.STARTS.limit({ key: request.headers.get("CF-Connecting-IP") || "local" });
      if (!success) return Response.json({ ok: false, reason: "That was a lot at once. Please wait a minute and try again." }, { status: 429 });
    }
    const shard = await circleOf(request, pathname);
    if (shard) return env.CIRCLES.get(env.CIRCLES.idFromName(shard)).fetch(request);
    // Pages, pictures and manifests need nobody's data.
    return new Host({ ...settings(env, origin), store: { get: async () => undefined, put: async () => {} } }).handle(request);
  },
};

export class Circle extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.written = new Map();
  }

  async get(id) {
    const pieces = await this.ctx.storage.list({ prefix: `${id}/` });
    if (!pieces.size) return undefined;
    const text = [...pieces.values()].join("");
    this.written.set(id, { text, pieces: pieces.size });
    const record = JSON.parse(text);
    if (!record.until) await this.endAt(minutes() + UNUSED);
    return record;
  }

  /** Looking at a page changes nothing, so it writes nothing. */
  async put(id, record) {
    const text = JSON.stringify(record);
    const before = this.written.get(id);
    if (before?.text === text) return;
    const pieces = {};
    let count = 0;
    for (let at = 0; at < text.length; at += PIECE) pieces[`${id}/${String(count++).padStart(3, "0")}`] = text.slice(at, at + PIECE);
    const old = [];
    for (let i = count; i < (before?.pieces || 0); i++) old.push(`${id}/${String(i).padStart(3, "0")}`);
    const saving = [this.ctx.storage.put(pieces), ...(old.length ? [this.ctx.storage.delete(old)] : [])];
    this.written.set(id, { text, pieces: count });
    if (!before) saving.push(this.endAt(record.until || minutes() + UNUSED));
    await Promise.all(saving);
  }

  async fetch(request) {
    const { origin } = new URL(request.url);
    this.host ||= new Host({ ...settings(this.env, origin), shard: this.shard(), store: this });
    return this.host.handle(request);
  }

  shard() { return this.ctx.id.name; }
  endAt(minute) { return this.ctx.storage.setAlarm(minute * 60000); }

  /** The visit is over, or nobody uses the circle. Nothing of it is kept. */
  async alarm() {
    await this.ctx.storage.deleteAll();
    this.written.clear();
    this.host = null;
  }
}
