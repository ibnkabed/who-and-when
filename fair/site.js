// Mounts the agent. The page works without it.
import { boot } from "./runtime/index.js";

const status = document.querySelector("#assistant-status");
const base = new URL("./", import.meta.url).href;
try {
  const { engine } = await boot("#agent-app", { originUrl: base, sandboxWorkerUrl: new URL("runtime/sandbox-worker.js", base).href });
  const settings = document.querySelector("#agent-app .ns-settings");
  if (settings) settings.open = false;
  status.textContent = engine.byokKey || engine.mockLLM || engine.publisherFundedLLM ? "Say who shares it and how often each has done it." : "To talk to it, add an AI key under AI model settings. Everything above works without one.";
} catch (error) {
  status.textContent = "The agent could not load. The rest of the page still works.";
  console.error(error);
}
