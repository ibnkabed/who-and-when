// Whose turn it is among people who have no circle here: names and counts in, a name out.
// The same rule as in a circle (core/rules.js). It stores nothing and asks no server.
import { FREE, NO, whoseTurn } from "../core/rules.js";

export const MOST = 12;
const AHEAD = 5;
const refuse = (reason) => ({ ok: false, reason });
const times = (count) => ["not gone yet", "gone once", "gone twice"][count] ?? `gone ${count} times`;

/** people: [{name, turns, away}] in the group's own order. last: who went most recently. */
export function fairTurn({ people = [], last = "" } = {}) {
  const group = people.map(({ name, turns = 0, away = false }) => ({ name: String(name ?? "").normalize("NFC").trim().replace(/\s+/g, " "), turns, away }));
  if (group.length < 2 || group.length > MOST) return refuse(`Give two to ${MOST} people.`);
  if (group.some(({ name }) => !/^[\p{L}\p{N}][\p{L}\p{M}\p{N}'’. -]{0,23}$/u.test(name))) return refuse("Use short names, in letters or numbers.");
  if (group.some(({ turns }) => !Number.isInteger(turns) || turns < 0 || turns > 999)) return refuse("Turns must be whole numbers from 0 to 999.");
  const same = (a, b) => a.toLowerCase() === b.toLowerCase();
  if (group.some((one, i) => group.some((other, j) => j > i && same(one.name, other.name)))) return refuse("Two people there have the same name. Add an initial.");
  const latest = String(last ?? "").trim();
  const went = latest ? group.findIndex(({ name }) => same(name, latest)) : -1;
  if (latest && went < 0) return refuse("Whoever went last must be one of the people.");

  // Keys keep the group's order, so that people who are level are taken in that order.
  const key = (i) => `p${String(i).padStart(2, "0")}`;
  const ledger = group.flatMap(({ turns }, i) => Array.from({ length: turns }, () => ({ task: "", person: key(i), at: 0 })));
  const mark = (i, at) => { ledger.push({ task: "", person: key(i), at }); };
  if (went >= 0) {
    const counted = ledger.find((turn) => turn.person === key(went));
    if (!counted) return refuse(`${group[went].name} went last, so count at least one turn there.`);
    counted.at = 1;
  }
  const pick = (answers) => whoseTurn(answers, ledger, "").map((one) => Number(one.person.slice(1)));
  const order = pick(Object.fromEntries(group.map(({ away }, i) => [key(i), away ? NO : FREE])));
  if (!order.length) return refuse("Nobody can this time.");

  const [chosen, second] = order;
  const reason = second === undefined ? "Nobody else can this time."
    : group[chosen].turns < group[second].turns ? `${group[chosen].name} has ${times(group[chosen].turns)}; ${group[second].name}, next in line, has ${times(group[second].turns)}.`
      : second === went ? `${group[chosen].name} and ${group[second].name} are level, and ${group[second].name} went last.`
        : `${group[chosen].name} and ${group[second].name} are level, so your own order decides.`;
  const everyone = Object.fromEntries(group.map((_, i) => [key(i), FREE]));
  const next = [];
  mark(chosen, 2);
  for (let at = 3; next.length < AHEAD; at++) { const [i] = pick(everyone); next.push(group[i].name); mark(i, at); }
  return { ok: true, person: group[chosen].name, reason, ifNot: order.slice(1).map((i) => group[i].name), after: next };
}

/** The one thing this site does for its own agent and for anyone else's. */
export const WHOSE_TURN = {
  name: "whose_turn",
  description: "Work out whose turn it is at a shared task: whoever has done it least, then whoever did it longest ago. Returns the person, the reason, who follows if they can't, and the next five turns. Initials or labels such as A and B are enough. Changes and stores nothing.",
  effect: "read",
  inputSchema: {
    type: "object", additionalProperties: false, required: ["people"],
    properties: {
      people: {
        type: "array", minItems: 2, maxItems: MOST, description: "Everyone who shares the task, in any order. People who are level are taken in this order.",
        items: {
          type: "object", additionalProperties: false, required: ["name", "turns"],
          properties: {
            name: { type: "string", maxLength: 24, description: "A short name, an initial or a label." },
            turns: { type: "integer", minimum: 0, maximum: 999, description: "How many times they have done it so far." },
            away: { type: "boolean", description: "True when they can't this time." },
          },
        },
      },
      last: { type: "string", maxLength: 24, description: "Who did it most recently, when known." },
    },
  },
  execute: async (args) => fairTurn(args),
};
