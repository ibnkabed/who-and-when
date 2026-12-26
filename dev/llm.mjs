// Which model answers the agents in development:
//   SCRIPTED=1       fixed answers from scripted-model.mjs, no key
//   MODEL_KEY        a real model at Otari; serve.mjs adds the key, so no page ever holds it.
//                    MODEL_URL and MODEL_NAME try the same pages on another provider.
//   neither          each visitor adds a key of their own on the page
const base_url = "http://localhost:4110/api/v1";
const { MODEL_KEY: key, MODEL_URL: url = "https://api.otari.ai/api/v1", MODEL_NAME: name } = process.env;
const wait = (seconds) => new Promise((resolve) => setTimeout(resolve, seconds * 1000));

export const llm = process.env.SCRIPTED === "1" ? { base_url, mock: true } : process.env.MODEL_KEY ? { base_url, publisher_funded: true } : null;

/** Pass one request on to the real model. A busy free plan says how long to wait. */
export async function askModel(body) {
  const request = JSON.parse(body);
  if (name) request.model = name;
  for (let tries = 0; ; tries++) {
    const reply = await fetch(`${url}/chat/completions`, { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` }, body: JSON.stringify(request) });
    if (reply.status !== 429 || tries === 4) return { status: reply.status, type: reply.headers.get("Content-Type") || "text/event-stream", text: await reply.text(), waited: tries };
    await wait(Math.min(60, Number(reply.headers.get("Retry-After")) || 10));
  }
}
