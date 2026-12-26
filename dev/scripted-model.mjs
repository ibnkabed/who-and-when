// A stand-in for the AI model in tests: fixed rules, no key, no cost. It speaks the same
// streaming format as a real provider, so the agents run exactly as they would with one.
const TURN = { task: "Take Grandpa Joe to the doctor", start: "2027-01-07T15:00", end: "2027-01-07T17:00" };
const MEETING = { subject: "Plan Grandpa's care", firstDay: "2027-01-06", days: 2, fromHour: 10, toHour: 21, minutes: 60 };
const say = (content) => ({ content });
const use = (...calls) => ({ tool_calls: calls.map(([name, args], index) => ({ index, id: `call_${name}_${Date.now()}`, type: "function", function: { name, arguments: JSON.stringify(args) } })) });

export function nextStep({ messages, tools = [] }) {
  const last = messages.findLastIndex((message) => message.role === "user");
  const text = String(messages[last]?.content || "");
  const results = {};
  const names = Object.fromEntries(messages.flatMap((message) => message.tool_calls || []).map((toolCall) => [toolCall.id, toolCall.function.name]));
  for (const message of messages.slice(last + 1)) if (message.role === "tool") {
    let data = message.content;
    try { data = JSON.parse(data); } catch { /* an error message, in words */ }
    results[names[message.tool_call_id] || message.name] = data?.result ?? data;
  }
  const has = (name) => tools.some((tool) => tool.function.name === name);
  if (has("website_answer_circle")) {
    const answer = results.website_answer_circle;
    return answer ? say(answer.summary || answer.reason || String(answer)) : use(["website_answer_circle", {}]);
  }
  const meeting = /when|hour|meet/i.test(text);
  const ask = results[meeting ? "website_ask_when_to_meet" : "website_ask_whose_turn"];
  if (!ask) return meeting ? use(["website_ask_when_to_meet", MEETING]) : use(["website_ask_whose_turn", TURN]);
  if (!ask.ok) return say(ask.reason || String(ask));
  const people = tools.map((tool) => tool.function.name).filter((name) => name.endsWith("_answers"));
  if (!people.some((name) => name in results)) return use(...people.map((name) => [name, { request: "Can you, for the question that came with this?" }]));
  const decision = results.website_decide;
  if (!decision) return use(["website_decide", {}]);
  if (!decision.ok) return say(decision.reason || String(decision));
  if (decision.options) return say(decision.options.map((option) => `${option.option}. ${option.start.replace("T", " ")}`).join("\n"));
  if (!results.website_send_request) return use(["website_send_request", {}]);
  return say(`It is ${decision.person}'s turn. I have asked, and nothing moves until ${decision.person} says yes.`);
}

export function stream(body) {
  const delta = nextStep(body);
  const chunk = (value, finish_reason = null) => `data: ${JSON.stringify({ model: "neuro-san-mock", choices: [{ index: 0, delta: value, finish_reason }] })}\n\n`;
  return `${chunk(delta)}${chunk({}, delta.tool_calls ? "tool_calls" : "stop")}data: [DONE]\n\n`;
}
