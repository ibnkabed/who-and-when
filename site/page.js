// The owner's page. Every rule lives on the server; this only asks and shows.
import { call, ownerLink } from "./api.js";
import { CIRCLE } from "./circle.js";
import { confirmRequest, say, sheet } from "./confirm.js";
import { goOn, negotiate } from "./negotiate.js";

const $ = (selector) => document.querySelector(selector);
const el = (tag, props = {}, ...children) => { const node = Object.assign(document.createElement(tag), props); node.append(...children.filter((child) => child !== null)); return node; };
const button = (text, onclick, className = "") => el("button", { type: "button", textContent: text, onclick, className });
const others = CIRCLE.members.filter((member) => member.id !== CIRCLE.me);
const LEVELS = [[1, "Fixed"], [2, "Important"], [3, "Flexible"], [0, "Doesn't count"]];
const ANSWER = { free: "Free", movable: "Can, if something moves", no: "Not available", silent: "No answer" };
const ANSWER_TIMES = { ...ANSWER, free: "Some times work", no: "No time works" };
let data = null;
let view = "";

async function run(path, body) {
  const reply = await call(path, body);
  if (!reply.ok) await sheet("That didn't work", (close) => [el("p", { textContent: reply.reason }), button("OK", () => close(true), "go")]);
  await refresh();
  return reply;
}

// --- Asking -------------------------------------------------------------------------

const chosen = new Set(others.map((member) => member.id));
const face = (name) => el("span", { className: "face", textContent: name[0], ariaHidden: "true" });

function showPeople(answers = null, words = ANSWER) {
  $("#people").replaceChildren(...others.map((member) => {
    const status = answers?.[member.id];
    const chip = button("", () => { if (chosen.has(member.id) && chosen.size > 1) chosen.delete(member.id); else chosen.add(member.id); $("#result").replaceChildren(); showPeople(); }, `person ${status || ""}`);
    chip.setAttribute("aria-pressed", chosen.has(member.id));
    chip.append(face(member.name), el("span", {}, el("b", { textContent: member.name }), el("small", { textContent: !chosen.has(member.id) ? "Not asked" : answers ? words[status] || "Asking…" : "Will be asked" })));
    return chip;
  }));
}

async function find(question) {
  const answers = {};
  const people = [...chosen];
  $("#find").disabled = true;
  $("#result").replaceChildren();
  const words = question.kind === "meeting" ? ANSWER_TIMES : ANSWER;
  showPeople(answers, words);
  try {
    const found = await negotiate({ ...question, people }, (member, status) => { answers[member.id] = status; showPeople(answers, words); });
    showFound(found, question);
  } catch (error) {
    console.error(error);
    $("#result").replaceChildren(el("p", { textContent: "I couldn't finish that. Please try again." }));
  } finally { $("#find").disabled = false; }
}

const showFound = (found, question) => $("#result").replaceChildren(...(found.ok ? (found.options ? showTimes(found) : showTurn(found)) : showNothing(found, question)));

async function send(found, option) {
  const ask = await call("status", { askId: found.askId });
  if (!ask.ok) { $("#result").append(el("p", { className: "wrong", role: "alert", textContent: ask.reason })); return; }
  if (!await confirmRequest(ask, option)) return;
  if ((await run("send", { askId: found.askId, option })).ok) $("#result").replaceChildren();
}

const silent = (found) => found.noAnswerFrom.length ? el("p", { className: "note", textContent: `No answer from ${found.noAnswerFrom.join(", ")}.` }) : null;

function showTurn(found) {
  const most = Math.max(1, ...found.turns.map((turn) => turn.count));
  return [
    el("p", { className: "big", textContent: found.isYou ? "It's your turn" : `It's ${found.person}'s turn` }),
    el("ul", { className: "tally" }, ...found.turns.map((turn) => el("li", {}, el("span", { textContent: turn.name }), el("i", { style: `width:${(turn.count / most) * 45 + 2}%` }), el("span", { textContent: `${turn.count} so far` })))),
    ...(found.somethingMoves ? [el("p", { className: "note", textContent: found.isYou ? "Something flexible of yours moves." : `Something flexible moves, if ${found.person} agrees.` })] : []),
    ...[silent(found)].filter(Boolean),
    button(found.isYou ? "I've got it" : `Ask ${found.person}`, () => void send(found, 1), "go"),
  ];
}

const showTimes = (found) => [
  ...[silent(found)].filter(Boolean),
  el("p", { className: "big", textContent: found.options.length === 1 ? "One time works" : `${found.options.length} times work for ${found.noAnswerFrom.length ? "the rest" : "everyone"}` }),
  el("div", { className: "times" }, ...found.options.map((option) => {
    const card = button("", () => void send(found, option.option), "time");
    card.append(el("b", { textContent: say.day(option.start) }), el("span", { textContent: `${say.hour(option.start)} to ${say.hour(option.end)}` }), el("small", { textContent: option.movesSomethingFor.length ? `Something moves for ${option.movesSomethingFor.join(", ")}` : "Nothing has to move" }));
    return card;
  })),
];

const showNothing = (found, question) => [
  el("p", { textContent: found.reason }),
  ...(found.noAnswerFrom?.length || found.offline ? [button("Try again", () => void find(question), "go")] : []),
  ...(found.canGoOn ? [button(`Go on without ${found.noAnswerFrom.join(" and ")}`, async () => showFound(await goOn(found.askId), question))] : []),
  ...(found.canAskAgain ? [button("It matters more. Ask again", () => void find({ ...question, important: true }), "go")] : []),
];

const formData = (form) => Object.fromEntries(new FormData(form));
$("#form-who").onsubmit = (event) => {
  event.preventDefault();
  const { task, day, start, end } = formData(event.target);
  void find({ kind: "turn", label: task, start: `${day}T${start}`, end: `${day}T${end}` });
};
$("#form-when").onsubmit = (event) => {
  event.preventDefault();
  const { subject, day, days, hours, minutes } = formData(event.target);
  const [fromHour, toHour] = hours.split("-").map(Number);
  void find({ kind: "meeting", label: subject, firstDay: day, days: Number(days), fromHour, toHour, minutes: Number(minutes) });
};
function openTab(name) {
  for (const other of ["who", "when"]) {
    $(`#tab-${other}`).setAttribute("aria-selected", other === name);
    $(`#form-${other}`).hidden = other !== name;
  }
  $("#find").setAttribute("form", `form-${name}`);
  $("#find").textContent = name === "who" ? "Find who" : "Find times";
  $("#result").replaceChildren();
  showPeople();
}
for (const name of ["who", "when"]) $(`#tab-${name}`).onclick = () => openTab(name);

// The agent found it: the same result, and the same buttons, as when the owner asks here.
window.addEventListener("circle-decided", ({ detail: found }) => {
  openTab(found.options ? "when" : "who");
  $("#result").replaceChildren(el("p", { className: "note", textContent: `Your agent asked: ${found.about}` }), ...(found.options ? showTimes(found) : showTurn(found)));
});

function prepareForms() {
  const form = $("#form-who");
  const hours = Array.from({ length: 36 }, (_, i) => `${String(6 + (i >> 1)).padStart(2, "0")}:${i % 2 ? "30" : "00"}`);
  for (const name of ["start", "end"]) form.elements[name].replaceChildren(...hours.map((hour) => el("option", { value: hour, textContent: say.hour(`2027-01-01T${hour}`) })));
  form.elements.start.value = "15:00";
  form.elements.end.value = "17:00";
  const day = (after) => new Date(Date.parse(`${data.now}:00Z`) + after * 86400000).toISOString().slice(0, 10);
  for (const picker of [form.elements.day, $("#form-when").elements.day]) {
    picker.replaceChildren(...Array.from({ length: 21 }, (_, i) => el("option", { value: day(i), textContent: ["today", "tomorrow"][i] || say.short(`${day(i)}T12:00`) })));
    picker.value = day(2);
  }
  if (data.tasks[0]) form.elements.task.value = data.tasks[0].task;
  const sample = data.circle.sample?.pages[0].name === data.me ? data.circle.sample.question : null;
  if (sample) {
    const to = sample.kind === "turn" ? form : $("#form-when");
    const { label, kind, ...fields } = sample;
    for (const [name, value] of Object.entries({ ...fields, [kind === "turn" ? "task" : "subject"]: label })) to.elements[name].value = value;
    openTab(kind === "turn" ? "who" : "when");
  }
  form.elements.start.onchange = () => { if (form.elements.end.value <= form.elements.start.value) form.elements.end.selectedIndex = Math.min(hours.length - 1, form.elements.start.selectedIndex + 2); };
}

// --- What needs the owner --------------------------------------------------------------

function showNeeds() {
  const cards = [
    ...data.requests.map((request) => el("article", { className: "card need" },
      el("p", { className: "from", textContent: request.fromYou ? "Can you step in?" : `${request.from} asks` }),
      el("h2", { textContent: request.label }), el("p", { textContent: say.span(request) }),
      ...request.moves.map((move) => el("p", { className: "moves", textContent: `Your ${move.title} moves to ${say.day(move.to)}${move.allDay ? "" : `, ${say.hour(move.to)}`}. Only you see this.` })),
      request.possible ? null : el("p", { className: "note", textContent: "This no longer fits your calendar." }),
      el("div", { className: "row" }, Object.assign(button(request.kind === "turn" ? "I've got it" : "Yes, that works", () => void run("reply", { id: request.id, yes: true }), "go"), { disabled: !request.possible }), button("I can't", () => void run("reply", { id: request.id, yes: false }))))),
    ...data.toMove.map((item) => el("article", { className: "card need" },
      el("p", { className: "from", textContent: `One step in ${item.calendar}` }),
      el("h2", { textContent: `Move ${item.title}` }), el("p", { textContent: `To ${say.span(item)}. Your calendar link is read-only, so this one is yours to do.` }),
      el("div", { className: "row" }, button("I moved it", () => void run("moved", { id: item.id }), "go")))),
  ];
  $("#needs").hidden = !cards.length;
  $("#needs").replaceChildren(...cards);
}

const STAGE = { settled: "All set", declined: "Didn't work out", reopened: "Off for now" };
function going(ask) {
  if (ask.stage === "waiting") return `Waiting for ${ask.waitingFor.join(", ")}`;
  if (ask.stage === "settled") return `All set: ${ask.people.join(", ")}`;
  const not = [...ask.declinedBy, ...ask.noReplyFrom];
  const asked = not.length ? ` Not ${not.join(", ")}.` : "";
  return ask.nobody ? `Nobody else can.${asked}` : `${STAGE[ask.stage]}.${asked}`;
}
/** Nobody has to sit and wait: there is always a next step. */
function goingButtons(ask) {
  const act = (text, path, more = {}) => button(text, () => void run(path, { askId: ask.askId, ...more }));
  if (ask.stage === "waiting") return ask.kind === "turn" ? [act("Ask the next person", "next"), act("Call it off", "off")] : [act("Call it off", "off")];
  if (ask.stage === "settled" && ask.people.includes(data.me)) return [button("I can't make it", () => void run("cant", { id: ask.askId }), "warn")];
  if (ask.stage !== "declined") return [];
  if (ask.kind === "turn") return ask.nobody ? (ask.canAskAgain ? [act("It matters more. Ask again", "next", { important: true })] : []) : [act("Ask the next person", "next")];
  return [button("Find another time", () => { openTab("when"); $("#form-when").elements.subject.value = ask.label; $("#tab-when").scrollIntoView({ block: "center" }); $("#find").focus({ preventScroll: true }); })];
}
function showGoing() {
  $("#going").hidden = !data.asks.length;
  $("#going div").replaceChildren(...data.asks.map((ask) => el("article", { className: `ask-line ${ask.stage}` },
    el("b", { textContent: ask.label }), el("span", { textContent: say.span(ask) }),
    el("small", { textContent: going(ask) }), el("div", { className: "row" }, ...goingButtons(ask)))));
}

// --- The owner's days ---------------------------------------------------------------------

function levelPicker(event) {
  const picker = el("select", { className: `level l${event.level}`, onchange: () => void run("level", { id: event.id, level: Number(picker.value) }) }, ...LEVELS.map(([value, name]) => el("option", { value, textContent: name })));
  picker.setAttribute("aria-label", `How firm is ${event.title}?`);
  picker.value = event.level;
  return picker;
}

function download(event) {
  const url = URL.createObjectURL(new Blob([event.ics], { type: "text/calendar" }));
  el("a", { href: url, download: "who-and-when.ics" }).click();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

const openEvent = (event) => sheet(event.title, (close) => [
  el("p", { textContent: event.allDay ? say.day(event.start) : say.span(event) }),
  ...(event.agreed ? [
    el("p", { className: "note", textContent: "You agreed to this here. Put it in your own calendar too:" }),
    el("div", { className: "row" }, el("a", { className: "button", href: event.google, target: "_blank", rel: "noopener", textContent: "Google Calendar" }), button("iPhone, Android or computer", () => download(event))),
    button("I can't make it", async () => { close(true); await run("cant", { id: event.id }); }, "warn"),
    el("p", { className: "note", textContent: "Everyone hears at once, and the next person is asked." }),
  ] : event.calendar ? [el("p", { className: "note", textContent: `From ${event.calendar}. Change it there.` })] : [button("Remove", async () => { close(true); await run("event/remove", { id: event.id }); }, "warn")]),
  button("Close", () => close(false)),
]);

function showDays() {
  const days = Map.groupBy(data.events, (event) => (event.start < data.now ? data.now : event.start).slice(0, 10));
  const unsorted = data.events.filter((event) => !event.sorted && !event.allDay);
  $("#unsorted").hidden = !unsorted.length;
  $("#unsorted").textContent = `${unsorted.length} from your calendars count as Fixed until you say otherwise. Mark what can move as Flexible.`;
  $("#days").replaceChildren(...(days.size ? [...days].map(([day, events]) => el("div", { className: "day" },
    el("h3", { textContent: day === data.now.slice(0, 10) ? "Today" : say.day(`${day}T12:00`) }),
    ...events.map((event) => el("div", { className: `event l${event.level}` },
      button("", () => void openEvent(event), "what"), event.agreed ? el("span", { className: "level agreed", textContent: "Agreed" }) : levelPicker(event)))))
    : [el("p", { className: "empty", textContent: "Nothing yet. Connect a calendar, or add what you have on." })]));
  document.querySelectorAll(".event .what").forEach((node, i) => {
    const event = [...days.values()].flat()[i];
    node.append(el("time", { textContent: event.allDay ? "All day" : say.hour(event.start) }), el("span", { textContent: event.title }), ...(event.locked && !event.allDay && event.level ? [el("small", { textContent: "Under 24 hours: stays put" })] : []));
  });
}

$("#add-event").onclick = () => sheet("Add something", (close) => {
  const form = el("form", { className: "fields" });
  const field = (label, input) => el("label", { textContent: label }, input);
  const day = data.now.slice(0, 10);
  const level = el("select", { name: "level" }, ...LEVELS.slice(0, 3).map(([value, name]) => el("option", { value, textContent: name })));
  form.append(field("What", el("input", { name: "title", required: true, maxLength: 120 })), field("Day", el("input", { name: "day", type: "date", required: true, min: day, value: day })),
    field("From", el("input", { name: "start", type: "time", required: true, value: "10:00" })), field("To", el("input", { name: "end", type: "time", required: true, value: "11:00" })), field("How firm", level),
    el("button", { className: "go", textContent: "Add" }), button("Cancel", () => close(false)));
  form.onsubmit = async (event) => { event.preventDefault(); const f = formData(form); close(true); await run("event", { title: f.title, start: `${f.day}T${f.start}`, end: `${f.day}T${f.end}`, level: Number(f.level) }); };
  return [form];
});

// --- The circle ---------------------------------------------------------------------------

async function copy(node, text) {
  const before = node.textContent;
  try { await navigator.clipboard.writeText(text); node.textContent = "Copied"; setTimeout(() => { node.textContent = before; }, 2000); }
  catch { await sheet("Copy this link", (close) => [el("input", { value: text, readOnly: true, ariaLabel: "Link" }), button("Done", () => close(true), "go")]); }
}

async function share(node, invite) {
  const text = `${data.me} invited you to ${data.circle.name} on Who & When.`;
  if (!navigator.share) return copy(node, `${text} ${invite.link}`);
  try { await navigator.share({ text, url: invite.link }); } catch (error) { if (error.name !== "AbortError") await copy(node, `${text} ${invite.link}`); }
}

function showCircle() {
  const { name, members, invites, canInvite } = data.circle;
  const node = $("#circle");
  node.hidden = !name || !!data.circle.sample;
  if (node.hidden) return;
  // While people are still to come, that is the first thing to do, so it goes on top.
  const waiting = invites.length || members.length === 1;
  node.className = waiting ? "card" : "";
  if (waiting) $("#needs").after(node); else $("aside").prepend(node);
  $("#circle-title").textContent = name;
  $("#circle ul").replaceChildren(
    ...members.map((member) => el("li", { className: "row" }, el("span", { className: "row" }, face(member.name), el("b", { textContent: member.name })), el("small", { textContent: member.id === CIRCLE.me ? "You" : "Joined" }))),
    ...invites.map((invite) => el("li", { className: "row" }, el("span", { className: "row" }, face(invite.name), el("span", {}, el("b", { textContent: invite.name }), el("small", { textContent: "Not here yet" }))),
      el("span", { className: "row" }, button("Cancel", () => void run("invite/cancel", { id: invite.id }), "plain"), button("Send link", (event) => void share(event.currentTarget, invite), "go")))));
  $("#invite").hidden = !canInvite;
}
$("#invite").onsubmit = async (event) => { event.preventDefault(); const form = event.target; if ((await run("invite", formData(form))).ok) form.reset(); };
$("#my-link").onclick = (event) => void copy(event.currentTarget, ownerLink());

/** Someone joined: the agent and the forms start again with them, unless the owner is busy. */
function newcomers() {
  const same = data.circle.members.length === CIRCLE.members.length;
  if (!same && !$("dialog[open]") && !$("#result").childElementCount && !["INPUT", "SELECT", "TEXTAREA"].includes(document.activeElement?.tagName)) location.reload();
}

// --- Calendars ----------------------------------------------------------------------------

const GUIDES = {
  google: { title: "Connect Google Calendar", steps: ["On a computer, open Google Calendar, then Settings.", "Under Settings for my calendars, choose your calendar, then Integrate calendar.", "Copy the Secret address in iCal format and paste it here."], note: "The link only lets this page read. Google lets you reset it at any time." },
  icloud: { title: "Connect iPhone or iCloud", steps: ["In the Calendar app on iPhone, tap Calendars, then the info button beside your iCloud calendar.", "Turn on Public Calendar, then tap Share Link and copy it.", "Paste the link here."], note: "Apple calls it public: anyone who has this link can read that calendar. Prefer to keep it closed? Use a calendar file instead." },
  android: { title: "Connect an Android phone", steps: ["If your phone's calendar shows your Google account, connect Google Calendar: it is the same calendar.", "If you keep events only on the phone, export them from your calendar app as an .ics file, if it offers that, and add the file here."], next: [["Connect Google", "google"], ["Add a file", "file"]] },
  file: { title: "Add a calendar file", steps: ["Export your calendar as an .ics file and choose it here."], note: "A file is a copy: add it again when your calendar changes.", file: true },
};

const connect = (id) => sheet(GUIDES[id].title, (close) => {
  const guide = GUIDES[id];
  const steps = el("ol", {}, ...guide.steps.map((step) => el("li", { textContent: step })));
  const note = guide.note ? el("p", { className: "note", textContent: guide.note }) : null;
  const wrong = el("p", { className: "wrong", role: "alert" });
  const cancel = button("Cancel", () => close(false));
  if (guide.next) return [steps, el("div", { className: "row" }, ...guide.next.map(([text, next]) => button(text, () => { close(false); setTimeout(() => void connect(next)); }, "go"))), cancel];
  const input = guide.file ? el("input", { type: "file", accept: ".ics,text/calendar", required: true, ariaLabel: "Calendar file" }) : el("input", { type: "url", required: true, placeholder: "Paste the link", autocomplete: "off", ariaLabel: "Calendar link" });
  const form = el("form", { className: "fields" }, input, wrong, el("button", { className: "go", textContent: "Connect" }), cancel);
  form.onsubmit = async (event) => {
    event.preventDefault();
    const go = form.querySelector(".go");
    go.disabled = true;
    const file = input.files?.[0];
    const reply = guide.file ? await call("calendar/file", { name: file.name.replace(/\.ics$/i, ""), text: await file.text() }) : await call("calendar/link", { url: input.value });
    go.disabled = false;
    if (reply.ok) { close(true); await refresh(); } else wrong.textContent = reply.reason;
  };
  return [steps, ...(note ? [note] : []), form];
});
document.querySelectorAll("[data-guide]").forEach((node) => { node.onclick = () => void connect(node.dataset.guide); });

function showSide() {
  $("#calendars").replaceChildren(...data.calendars.map((calendar) => el("li", {}, el("span", {}, el("b", { textContent: calendar.name }), el("small", { textContent: calendar.problem || `${calendar.events} events${calendar.kind === "file" ? ", a copy" : ""}` })), button("Remove", () => void run("calendar/remove", { id: calendar.id }), "plain"))));
  $("#turns").hidden = !data.tasks.length;
  $("#turns div").replaceChildren(...data.tasks.map((task) => el("article", {}, el("b", { textContent: task.task }), el("p", {}, ...task.turns.map((turn) => el("span", { className: "count", textContent: `${turn.name} ${turn.count}` }))), el("small", { textContent: `Next: ${task.next}` }))));
  $("#tasks").replaceChildren(...data.tasks.map((task) => el("option", { value: task.task })));
  $("#news ul").replaceChildren(...data.news.map((item) => el("li", { textContent: item.text })));
}

/** A sample circle: what to try, and the way to everyone else's page. */
function showSample() {
  const { sample } = data.circle;
  if (!sample) return;
  const [first] = sample.pages;
  $("#sample").hidden = false;
  const asked = data.asks.find((ask) => ask.stage === "waiting");
  const settled = data.asks.some((ask) => ask.stage === "settled" && ask.askId !== sample.agreed);
  const step = asked?.waitingFor.includes(data.me) ? `It comes back to ${data.me}. The answer is just below.` : asked ? `Now it is up to ${asked.waitingFor.join(" and ")}. Open that page to answer.` : settled ? "All set, and everyone's page agrees. Open them to see." : sample.hint;
  $("#sample p").textContent = data.me === first.name ? step : `This is ${data.me}'s own page. Only ${data.me} would see it. What ${first.name} asks shows up here.`;
  $("#sample div").replaceChildren(...sample.pages.map((page) => {
    const link = el("a", { className: "button", href: page.link, textContent: page.name });
    if (page.name === data.me) link.setAttribute("aria-current", "page");
    return link;
  }), el("a", { className: "button plain", href: "/", textContent: "Other stories" }));
}

export async function refresh() {
  const fresh = await call("mine");
  $("#closed").hidden = !fresh.private;
  $("#lost").hidden = fresh.ok || !!fresh.private;
  $("#home").hidden = !!fresh.private || !(fresh.ok || data);
  if (!fresh.ok) return;
  const first = !data;
  data = fresh;
  newcomers();
  // Redraw only when something changed, so an open list or a focused button stays put.
  const next = JSON.stringify({ ...fresh, now: fresh.now.slice(0, 13), calendars: fresh.calendars.map((calendar) => ({ ...calendar, syncedAt: 0 })) });
  if (next === view) return;
  view = next;
  $("#me").textContent = `${data.me}'s page`;
  if (first) { prepareForms(); showPeople(); }
  $(".ask").hidden = !others.length;
  showCircle(); showNeeds(); showGoing(); showDays(); showSide(); showSample();
}
await refresh();
window.addEventListener("focus", () => void refresh());
window.addEventListener("circle-changed", () => { $("#result").replaceChildren(); void refresh(); });
setInterval(() => { if (!document.hidden && !$("dialog[open]") ) void refresh(); }, 10000);
