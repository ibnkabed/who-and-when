// Calls this page's own server. The owner key stays in this browser: it arrives after the
// #, which no server sees, and leaves the address at once.
import { CIRCLE } from "./circle.js";

const base = new URL("./", import.meta.url);
const { story } = CIRCLE;
// In a story one key opens everyone's page, so that one visitor can play them all.
const KEY = `owner:${story ? `/${story}/` : base.pathname}`;
const given = new URLSearchParams(location.hash.slice(1)).get("owner");
if (given) localStorage.setItem(KEY, given);
if (story && location.hash === "#new") localStorage.removeItem(KEY);
if (given || location.hash === "#new") history.replaceState(null, "", location.pathname + location.search);

const lost = { ok: false, offline: true, reason: "I can't reach the server. Check your connection and try again." };
const post = (url, body, key = "") => fetch(url, { method: "POST", headers: { "Content-Type": "application/json", "X-Owner-Key": key }, body: JSON.stringify(body) }).catch(() => null);

/** Whoever opens a story gets a circle of their own to try it in. */
let visiting = null;
const visit = () => (visiting ||= (async () => {
  const { timeZone } = Intl.DateTimeFormat().resolvedOptions();
  const reply = await (await post("/start/sample", { story, timeZone }))?.json().catch(() => null);
  if (reply?.ok) localStorage.setItem(KEY, reply.key);
  visiting = null;
  return reply?.ok === true;
})());

/** What only looks is a GET. Everything that may change something is a POST. */
const LOOKS = ["mine", "status"];
const look = (url, body, key) => { for (const [name, value] of Object.entries(body)) if (value !== undefined) url.searchParams.set(name, value); return fetch(url, { headers: { "X-Owner-Key": key }, cache: "no-store" }).catch(() => null); };

/** Always answers: when the server cannot be reached, it says so instead of failing. */
export async function call(path, body = {}) {
  const send = () => (LOOKS.includes(path) ? look : post)(new URL(`api/${path}`, base), body, localStorage.getItem(KEY) || "");
  if (story && !localStorage.getItem(KEY) && !await visit()) return lost;
  let response = await send();
  // A story ends after two days. Opening it later simply starts it again.
  if (story && response?.status === 401 && await visit()) response = await send();
  if (!response) return lost;
  const reply = await response.json().catch(() => lost);
  return response.status === 401 ? { ...reply, private: true } : reply;
}

/** The same for a visiting agent: no owner key goes along. */
export async function guestCall(path, body) {
  const response = await fetch(new URL(`api/${path}`, base), {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
  });
  return response.json();
}

/** The link that opens this page as its owner, for another phone or computer. */
export const ownerLink = () => `${base.href}#owner=${localStorage.getItem(KEY)}`;

// The owner's link opened in a tab that already shows this page: start again with the key.
window.addEventListener("hashchange", () => { if (location.hash.includes("owner=") || location.hash === "#new") location.reload(); });
