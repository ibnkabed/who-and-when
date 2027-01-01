// The page: a list of people, and the answer under it, worked out again at every change.
import { MOST, fairTurn } from "./turn.js";

const list = document.querySelector("#people-list");
const answer = document.querySelector("#answer");
const make = (tag, props = {}, ...children) => { const node = Object.assign(document.createElement(tag), props); node.append(...children); return node; };
let people = [{ name: "Emma", turns: 3, last: true }, { name: "Jack", turns: 2 }, { name: "Ryan", turns: 1 }];

function row(person, i) {
  const who = () => person.name.trim() || `person ${i + 1}`;
  const count = make("output", { textContent: person.turns });
  const change = (by) => { person.turns = Math.min(999, Math.max(0, person.turns + by)); if (!person.turns) person.last = false; draw(`${by < 0 ? "less" : "more"}-${i}`); };
  const tick = (text, key) => {
    const box = make("input", { type: "checkbox", checked: Boolean(person[key]), id: `${key}-${i}` });
    box.onchange = () => {
      person[key] = box.checked;
      if (key === "last" && box.checked) { people.forEach((other) => { other.last = other === person; }); person.turns ||= 1; }
      draw(box.id);
    };
    return make("label", { className: "tick" }, box, text);
  };
  const name = make("input", { id: `name-${i}`, value: person.name, maxLength: 24, autocomplete: "off", placeholder: "Name", ariaLabel: `Name of person ${i + 1}` });
  name.oninput = () => { person.name = name.value; decide(); };
  return make("li", {},
    name,
    make("div", { className: "stepper" },
      make("button", { type: "button", id: `less-${i}`, textContent: "−", ariaLabel: `One turn less for ${who()}`, onclick: () => change(-1) }), count,
      make("button", { type: "button", id: `more-${i}`, textContent: "+", ariaLabel: `One turn more for ${who()}`, onclick: () => change(1) })),
    tick("went last", "last"), tick("can't this time", "away"),
    make("button", { type: "button", className: "plain remove", textContent: "×", ariaLabel: `Remove ${who()}`, disabled: people.length < 3, onclick: () => { people.splice(i, 1); draw("add"); } }));
}

function decide() {
  const named = people.filter(({ name }) => name.trim());
  if (named.length < 2) { answer.replaceChildren(make("p", { className: "note", textContent: "Add at least two names, and the answer comes up here." })); return; }
  const reply = fairTurn({ people: named.map(({ name, turns, away }) => ({ name, turns, away: Boolean(away) })), last: named.find(({ last }) => last)?.name });
  if (!reply.ok) { answer.replaceChildren(make("p", { textContent: reply.reason })); return; }
  answer.replaceChildren(
    make("p", { className: "big", textContent: `It's ${reply.person}'s turn.` }),
    make("p", { textContent: reply.reason }),
    make("p", { className: "note", textContent: `Then: ${reply.after.join(", ")}.` }));
}

function draw(focus) {
  list.replaceChildren(...people.map(row));
  document.querySelector("#add").disabled = people.length >= MOST;
  decide();
  if (focus) document.getElementById(focus)?.focus();
}

document.querySelector("#add").onclick = () => { people.push({ name: "", turns: 0 }); draw(`name-${people.length - 1}`); };
document.querySelector("#clear").onclick = () => { people = [{ name: "", turns: 0 }, { name: "", turns: 0 }, { name: "", turns: 0 }]; draw("name-0"); };
document.querySelector("#address").textContent = new URL("fair_turn", document.baseURI).href;
draw();
