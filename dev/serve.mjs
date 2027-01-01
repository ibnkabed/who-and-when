// Runs the sample circle on this computer: three sites, each with its own private server,
// the scripted model, and the place where new circles start. Every reply that leaves a home is kept for dev checks.
import http from "node:http";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Home, emptyState } from "../core/home.js";
import { Host } from "../core/host.js";
import { publicFile } from "../core/person-files.js";
import { NOW, TIME_ZONE, calendars, ledger, members, ownerKey, secrets } from "./people.mjs";
import { askModel, llm } from "./llm.mjs";
import { stream } from "./scripted-model.mjs";

const top = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dist = path.join(top, "dist");
const started = Date.now();
const now = () => NOW + Math.floor((Date.now() - started) / 60000);

async function read(request) {
  const parts = [];
  for await (const part of request) parts.push(part);
  return Buffer.concat(parts).toString("utf8");
}

/** A file under `root` as a Response, or null. */
async function file(root, name) {
  const full = path.resolve(root, name);
  if (!full.startsWith(root + path.sep)) return null;
  try { return publicFile(name.replace(/^(site|fair)\//, ""), await readFile(full)); } catch { return null; }
}
const page = async (root, pathname) => (await file(root, pathname.endsWith("/") ? `${pathname.slice(1)}index.html` : pathname.slice(1))) || new Response("Not found", { status: 404 });

async function answer(response, reply) {
  response.writeHead(reply.status, Object.fromEntries(reply.headers)).end(Buffer.from(await reply.arrayBuffer()));
}
const asRequest = async (request, base) => new Request(new URL(request.url, base), { method: request.method, headers: request.headers, ...(request.method === "POST" ? { body: await read(request) } : {}) });
const post = async (url, body) => (await fetch(url.replace("localhost", "127.0.0.1"), { method: "POST", body: JSON.stringify(body) })).json();

const listen = (port, handler) => http.createServer((request, response) => {
  handler(request, response).catch((error) => { console.error(error); if (!response.headersSent) response.writeHead(500); response.end(); });
}).listen(port, "127.0.0.1");

for (const { id, url } of members) {
  let state = emptyState(structuredClone(calendars[id]), structuredClone(ledger));
  const home = new Home({
    me: id, secret: secrets[id], circle: { timeZone: TIME_ZONE, members }, ownerKey: ownerKey(id), now,
    send: post,
  }, { get: async () => state, put: async (next) => { state = next; } });
  const root = path.join(dist, id);
  listen(Number(new URL(url).port), async (request, response) => {
    const { pathname } = new URL(request.url, url);
    await answer(response, pathname.startsWith("/api/") ? await home.handle(await asRequest(request, url)) : await page(root, pathname));
  });
  console.log(`${id}: ${url}/#owner=${ownerKey(id)}`);
}

// Where new circles start, on today's date. Here they last until this program stops.
const HOST = "http://127.0.0.1:4100";
const records = new Map();
const host = new Host({
  base: HOST, clock: () => Math.floor(Date.now() / 60000), send: post,
  store: { get: async (id) => records.get(id), put: async (id, record) => { records.set(id, record); } },
  asset: (name) => file(top, name),
  llm,
});
listen(4100, async (request, response) => answer(response, await host.handle(await asRequest(request, HOST))));
console.log(`new circles: ${HOST}/`);

// A stranger's site: the same files as Emma's, from an address nobody in the circle knows.
listen(4109, async (request, response) => answer(response, await page(path.join(dist, "emma"), new URL(request.url, "http://localhost").pathname)));

listen(4110, async (request, response) => {
  const headers = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "*" };
  if (request.method !== "POST") { response.writeHead(204, headers).end(); return; }
  const body = await read(request);
  seen.push(body);
  if (llm?.publisher_funded) {
    if (seen.length > MOST_CALLS) { response.writeHead(429, headers).end("Enough for one run."); return; }
    const reply = await askModel(body);
    replies.push(reply);
    response.writeHead(reply.status, { ...headers, "Content-Type": reply.type }).end(reply.text);
    return;
  }
  response.writeHead(200, { ...headers, "Content-Type": "text/event-stream", "X-Nsdeploy-LLM-Route": "mock" }).end(stream(JSON.parse(body)));
});
/** Everything the model was ever sent, for the leak check: GET http://127.0.0.1:4111/ */
const seen = [];
const replies = [];
const MOST_CALLS = 80;
listen(4111, async (request, response) => { response.writeHead(200, { "Access-Control-Allow-Origin": "*", "Content-Type": "application/json" }).end(JSON.stringify(request.url === "/replies" ? replies : seen)); });
