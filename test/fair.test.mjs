import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { fairTurn } from "../fair/turn.js";
import { registerActions } from "../fair/bridge/bridge-actions.js";
import { Host } from "../core/host.js";
import { publicFile } from "../core/person-files.js";

const people = (text, away = "") => text.split(" ").map((one) => ({ name: one[0], turns: Number(one.slice(1)), away: away.includes(one[0]) }));

test("whoever has gone least is next, and someone who can't is passed over", () => {
  const reply = fairTurn({ people: people("E3 J2 R1"), last: "E" });
  assert.equal(reply.person, "R");
  assert.deepEqual(reply.ifNot, ["J", "E"]);
  assert.deepEqual(reply.after, ["J", "R", "E", "J", "R"]);
  assert.equal(fairTurn({ people: people("E3 J2 R1", "R") }).person, "J");
  assert.equal(fairTurn({ people: people("A2 B2"), last: "a" }).person, "B");
  assert.equal(fairTurn({ people: people("A2 B2") }).person, "A");
});

test("a plan leaves everyone level, whatever the start", () => {
  for (let run = 0; run < 300; run++) {
    const group = Array.from({ length: 2 + (run % 6) }, (_, i) => ({ name: `P${i}`, turns: (run * 7 + i * 5) % 4 }));
    const { person, after } = fairTurn({ people: group });
    for (const name of [person, ...after]) {
      const one = group.find((other) => other.name === name);
      assert.equal(one.turns, Math.min(...group.map((other) => other.turns)));
      one.turns++;
    }
  }
});

test("what can't be answered is refused with a reason", () => {
  for (const question of [undefined, { people: people("A1") }, { people: people("A1 A2") }, { people: people("A1 B-1") }, { people: people("A1 B2"), last: "C" }, { people: people("A0 B2"), last: "A" }, { people: people("A1 B2", "AB") }, { people: [{ name: "<b>", turns: 1 }, { name: "B", turns: 1 }] }]) {
    const reply = fairTurn(question);
    assert.equal(reply.ok, false);
    assert.ok(reply.reason);
  }
});

test("the site serves everything its page and a caller need, and only the rule is shared", async () => {
  const root = new URL("../", import.meta.url);
  const host = new Host({
    base: "https://x.example", clock: () => 0, store: { get: async () => undefined },
    asset: async (name) => { try { return publicFile(name.replace(/^(site|fair)\//, ""), await readFile(new URL(name, root))); } catch { return null; } },
  });
  const get = (path) => host.handle(new Request(`https://x.example${path}`));
  for (const name of ["", "page.js", "turn.js", "site.js", "site-actions.js", "fair.css", "style.css", "assistant.css", "icon.png", "runtime/index.js", "bridge/action-bridge.html", "bridge/agent-manifest.json", "bridge/bridge-actions.js"]) assert.equal((await get(`/fair/${name}`)).status, 200, name);
  assert.equal((await get("/core/rules.js")).status, 200);
  for (const name of ["/core/home.js", "/fair/nothing.js"]) assert.equal((await get(name)).status, 404, name);
  for (const name of ["agent-manifest.json", "links.json", "fair_turn.network.json"]) assert.equal((await get(`/fair/${name}`)).headers.get("Access-Control-Allow-Origin"), "*", name);
  const shared = [];
  registerActions({ register: (action) => shared.push(action) });
  assert.deepEqual(shared.map(({ name, effect, callerOrigins }) => [name, effect, callerOrigins]), [["whose_turn", "read", ["*"]]]);
  assert.equal((await shared[0].execute({ people: people("A1 B0") })).person, "B");
});
