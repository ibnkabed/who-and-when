// Mounts the agent. The page works without it, and it uses the page's own confirmation.
import { boot } from "./runtime/index.js";
import { call } from "./api.js";
import { CIRCLE } from "./circle.js";
import { confirmRequest } from "./confirm.js";

const status = document.querySelector("#assistant-status");
const base = new URL("./", import.meta.url).href;

async function confirmSend(items) {
  if (items.length !== 1 || items[0].action !== "send_request") return false;
  const ask = await call("status");
  if (!ask.ok) throw new Error(ask.reason);
  return confirmRequest(ask, items[0].arguments.option);
}

// With nobody else here yet, the agent has no one to ask. It starts when someone joins.
if (CIRCLE.members.length < 2) document.querySelector("#assistant").hidden = true;
else try {
  const { engine } = await boot("#agent-app", { originUrl: base, sandboxWorkerUrl: new URL("runtime/sandbox-worker.js", base).href });
  engine.onActionConfirm = confirmSend;
  // The settings are long, and nothing else on the page needs them. The line above says where they are.
  const settings = document.querySelector("#agent-app .ns-settings");
  if (settings) settings.open = false;
  status.textContent = engine.byokKey || engine.mockLLM || engine.publisherFundedLLM ? "Ask in your own words. It asks the others' agents for you." : "To talk to it, add an AI key under AI model settings. Everything else here works without one.";
} catch (error) {
  status.textContent = "The agent could not load. The rest of the page still works.";
  console.error(error);
}
