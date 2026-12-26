// The one thing this person shares with the circle's agents: free, movable or no, for the
// times in a sealed pass. It runs on this person's own site, in a hidden frame, and asks
// this person's own server, which checks the pass and never says what is in the calendar.
import { guestCall } from "../api.js";
import { CIRCLE } from "../circle.js";

const me = CIRCLE.members.find((member) => member.id === CIRCLE.me);

export function registerActions(actions) {
  actions.register({
    name: "answer_circle",
    description: `Say whether ${me.name} can, for the question that came with this request. Takes no arguments. It gives no event, title or reason, and changes nothing.`,
    effect: "read",
    availability: "bridge",
    callerOrigins: [...new Set(CIRCLE.members.filter((member) => member.id !== me.id).map((member) => new URL(member.url).origin))],
    slyData: { reads: ["circle_pass"], writes: [`answer_${me.id}`] },
    inputSchema: { type: "object", additionalProperties: false, properties: {} },
    async execute(_args, { slyData }) {
      const { sealed, ...reply } = await guestCall("answer", { pass: slyData.circle_pass });
      return sealed ? { ...reply, sly_data: { [`answer_${me.id}`]: sealed } } : reply;
    },
  });
}
