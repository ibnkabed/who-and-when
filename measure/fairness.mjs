// One weekly task for a year, in a thousand invented circles. Who ends up carrying it?
// Every way of choosing gets the same people, the same free weeks and the same luck.
import { whoseTurn } from "../core/rules.js";
import { dice } from "./circle.mjs";

const WAYS = {
  "Who & When": ({ free, ledger }) => whoseTurn(free, ledger, "task")[0].person,
  // Everyone votes for someone else who is free, as they like. A tie is drawn.
  "A vote in the group": ({ able, people, random }) => {
    const votes = Object.fromEntries(able.map((person) => [person, 0]));
    for (const voter of people) { const others = able.filter((person) => person !== voter); if (others.length) votes[random.pick(others)]++; }
    const most = Math.max(...Object.values(votes));
    return random.pick(able.filter((person) => votes[person] === most));
  },
  // Some people answer "I'll do it" sooner than others, week after week.
  "Whoever says yes first": ({ able, eager, random }) => able.map((person) => ({ person, wait: -Math.log(1 - random.next()) / eager[person] })).sort((a, b) => a.wait - b.wait)[0].person,
  // A fixed list. Whoever is not free is skipped, and the list goes on from there.
  "A fixed rota": ({ able, people, last }) => { for (let i = 1; i <= people.length; i++) { const person = people[(people.indexOf(last) + i + people.length) % people.length]; if (able.includes(person)) return person; } },
};

export function measureFairness({ circles = 1000, weeks = 52, size = 4, seed = 11 } = {}) {
  const people = ["a", "b", "c", "d", "e"].slice(0, size);
  return Object.entries(WAYS).map(([name, choose]) => {
    let most = 0, gap = 0, streak = 0, half = 0;
    for (let circle = 0; circle < circles; circle++) {
      const world = dice(seed * 100003 + circle), random = dice(seed * 200003 + circle);
      const busy = Object.fromEntries(people.map((person) => [person, 0.1 + world.next() * 0.5]));
      const eager = Object.fromEntries(people.map((person) => [person, 0.5 + world.next() * 1.5]));
      const ledger = [];
      let run = 0, longest = 0, last;
      for (let week = 0; week < weeks; week++) {
        const able = people.filter((person) => world.next() >= busy[person]);
        if (!able.length) continue;
        const person = choose({ able, people, eager, last, ledger, random, free: Object.fromEntries(able.map((one) => [one, "free"])) });
        ledger.push({ task: "task", person, at: week });
        run = person === last ? run + 1 : 1;
        longest = Math.max(longest, run);
        last = person;
      }
      const turns = people.map((person) => ledger.filter((turn) => turn.person === person).length);
      const top = Math.max(...turns);
      most += top / ledger.length; gap += top - Math.min(...turns); streak += longest;
      if (top >= 1.5 * ledger.length / size) half++;
    }
    return { name, most: most / circles, gap: gap / circles, streak: streak / circles, overloaded: half / circles };
  });
}
