// Asks each person's own site, through the same bridge their agents use, without an AI
// model. The buttons on the page and the chat therefore get their answers the same way.
import { call } from "./api.js";
import { CIRCLE } from "./circle.js";
import { ActionBridgeClient } from "./runtime/action-transport.js";

async function askOne(member, pass) {
  const bridge = new ActionBridgeClient(`${member.url}/bridge/action-bridge.html`, member.name);
  try {
    // A site that is down must not hold up the others, so do not fall back to a popup.
    await bridge.connect();
    return await bridge.request("execute", { name: "answer_circle", args: {}, requestId: crypto.randomUUID(), slyData: { circle_pass: pass } });
  } catch {
    return { ok: false, status: "silent" };
  } finally { bridge.dispose(); }
}

/** Decide without those who did not answer. */
export const goOn = (askId) => call("decide", { askId, without: true });

/** onAnswer(member, status) runs as each person's site answers. */
export async function negotiate(question, onAnswer) {
  const ask = await call("ask", question);
  if (!ask.ok) return ask;
  const others = CIRCLE.members.filter((member) => ask.asking.includes(member.name));
  const answers = await Promise.all(others.map(async (member) => {
    const answer = await askOne(member, ask.pass);
    onAnswer(member, answer.status || "silent");
    return answer.sly_data?.[`answer_${member.id}`];
  }));
  return call("decide", { askId: ask.askId, answers: answers.filter(Boolean) });
}
