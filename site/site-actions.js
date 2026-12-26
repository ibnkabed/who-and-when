// What this page's agent can do for its owner. The rules run on the owner's server; the
// pass and the sealed answers travel as private data, so the model never sees them.
import { call } from "./api.js";
import { CIRCLE } from "./circle.js";
import { shown } from "./confirm.js";

const others = CIRCLE.members.filter((member) => member.id !== CIRCLE.me);
const text = (description, maxLength = 60) => ({ type: "string", description, maxLength });
const object = (properties, required = []) => ({ type: "object", additionalProperties: false, required, properties });
const people = { type: "array", items: { type: "string", enum: others.map((member) => member.id) }, maxItems: others.length, description: "Who to ask. Leave out to ask everyone." };
const important = { type: "boolean", description: "True only when the owner said, after a first try found nothing, that others may be asked to move important things." };

// A model does not know today's date, and is weak at weekdays, so it gets both.
const { now } = await call("mine").catch(() => ({}));
const days = now ? Array.from({ length: 14 }, (_, i) => new Date(Date.parse(`${now}:00Z`) + i * 86400000)).map((day) => `${day.toLocaleDateString("en-US", { weekday: "short", timeZone: "UTC" })} ${day.toISOString().slice(0, 10)}`) : [];
const calendar = now ? ` Today is ${days[0]}. Next: ${days.slice(1).join(", ")}.` : "";

async function start(question) {
  const { pass, askId, ...reply } = await call("ask", question);
  return pass ? { ...reply, sly_data: { circle_pass: pass } } : reply;
}

export function registerActions(actions) {
  actions.register({
    name: "ask_whose_turn",
    description: `Start here when a task passes between people (a drive, breakfast, cooking) and the owner asks who takes it. If the reply says newTask and one of knownTasks is the same task in other words, call this again with that exact name. Then call the tool of each person in "asking", once, and then decide. Changes no calendar.${calendar}`,
    effect: "write",
    slyData: { writes: ["circle_pass"] },
    inputSchema: object({ task: text("The task in the circle's words, the same each time so turns are counted."), start: text("Local start, YYYY-MM-DDTHH:MM."), end: text("Local end, YYYY-MM-DDTHH:MM."), people, important }, ["task", "start", "end"]),
    execute: ({ task, ...rest }) => start({ kind: "turn", label: task, ...rest }),
  });
  actions.register({
    name: "ask_when_to_meet",
    description: `Start here when the owner wants a time that suits several people. Then call the tool of each person in "asking", once, and then decide. Changes no calendar.${calendar}`,
    effect: "write",
    slyData: { writes: ["circle_pass"] },
    inputSchema: object({ subject: text("What the meeting is about."), firstDay: text("First day to look at, YYYY-MM-DD."), days: { type: "integer", minimum: 1, maximum: 7, description: "How many days in a row to look at, from the first." }, onlyDays: { type: "array", items: text("YYYY-MM-DD.", 10), maxItems: 7, description: "When the owner named separate days, such as Wednesday or Friday: just those dates, and then firstDay and days are not needed." }, fromHour: { type: "integer", minimum: 0, maximum: 23, description: "Earliest hour, 0 to 23. Needed whenever the owner named a part of the day: morning 8, afternoon 12, evening 17." }, toHour: { type: "integer", minimum: 1, maximum: 24, description: "Latest hour, 1 to 24, given together with fromHour: morning 12, afternoon 17, evening 22." }, minutes: { type: "integer", minimum: 15, maximum: 480, description: "Length in minutes." }, people, important }, ["subject"]),
    execute: ({ subject, ...rest }) => start({ kind: "meeting", label: subject, ...rest }),
  });
  actions.register({
    name: "decide",
    description: "Call after the people's agents have answered. The circle's rules choose whose turn it is, or up to three times that suit everyone. Report the result as it is; never choose yourself.",
    effect: "read",
    slyData: { reads: others.map((member) => `answer_${member.id}`) },
    inputSchema: object({}),
    async execute(_args, { slyData }) {
      const { askId, ...reply } = await call("decide", { answers: Object.values(slyData) });
      // The page shows the result with its own buttons, whatever the model goes on to say.
      if (reply.ok) window.dispatchEvent(new CustomEvent("circle-decided", { detail: { askId, ...reply } }));
      return reply;
    },
  });
  actions.register({
    name: "send_request",
    description: "Send the chosen person, or everyone in the meeting, a request. The owner confirms it on this page first, so do not ask in chat. Nothing moves in anyone's calendar until that person says yes on their own page.",
    effect: "irreversible",
    inputSchema: object({ option: { type: "integer", minimum: 1, maximum: 3, description: "For a meeting: the number of the time the owner chose." } }),
    execute: async ({ option }) => { const reply = await call("send", { askId: shown.askId, option }); window.dispatchEvent(new Event("circle-changed")); return reply; },
  });
  actions.register({
    name: "check_request",
    description: "For the latest question: read who has said yes and who is still to answer.",
    effect: "read",
    inputSchema: object({}),
    execute: () => call("status"),
  });
}
