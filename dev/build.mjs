// Makes one site per person in dist/, from the shared site/ and that person's circle.
// With --kit <agentify-website folder> it also runs the official builder's checks.
import { cp, mkdir, rm, writeFile } from "node:fs/promises";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { personFiles } from "../core/person-files.js";
import { llm } from "./llm.mjs";
import { TIME_ZONE, members } from "./people.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const kitAt = process.argv.indexOf("--kit");
const kit = kitAt > 0 ? process.argv[kitAt + 1] : null;

const json = (value) => `${JSON.stringify(value, null, 2)}\n`;

/** Run the official builder on one network. It reads one network per manifest, so give it one. */
async function check(out, doc, network) {
  const front = network.tools[0].name;
  const entry = doc.networks.find((item) => item.front_man === front);
  const folder = path.join(out, ".check", entry.name);
  const tools = network.tools[0].tools.filter((name) => name.startsWith("website_")).map((name) => name.slice(8));
  await mkdir(path.join(folder, "bridge"), { recursive: true });
  await writeFile(path.join(folder, "bridge/bridge-actions.js"), "");
  await writeFile(path.join(folder, `${entry.name}.hocon`), json(network));
  await writeFile(path.join(folder, "agent-manifest.json"), json({ ...doc, networks: [entry], agent_mcp: { ...doc.agent_mcp, network: entry.name, front_man: front }, actions: { ...doc.actions, agentTools: tools } }));
  const run = spawnSync(process.execPath, [path.join(kit, "scripts/build_network.mjs"), path.join(folder, `${entry.name}.hocon`), "--manifest", path.join(folder, "agent-manifest.json"), "--runtime", path.join(out, "runtime")], { encoding: "utf8", windowsHide: true });
  const notes = (run.stdout + run.stderr).split("\n").filter((line) => /ERROR|WARN|FAILED/.test(line));
  console.log(`${entry.name}: ${run.status === 0 ? "official build check passed" : "FAILED"}`, ...notes.map((line) => `\n  ${line}`));
  if (run.status) process.exitCode = 1;
  await rm(path.join(out, ".check"), { recursive: true, force: true });
}

await rm(path.join(root, "dist"), { recursive: true, force: true });
for (const { id } of members) {
  const out = path.join(root, "dist", id);
  await cp(path.join(root, "site"), out, { recursive: true });
  const files = personFiles({ me: id, members, timeZone: TIME_ZONE, llm });
  for (const [name, text] of Object.entries(files)) await writeFile(path.join(out, name), text);
  if (kit) for (const name of [`${id}_home`, `${id}_answers`]) await check(out, JSON.parse(files["agent-manifest.json"]), JSON.parse(files[`${name}.network.json`]));
}
console.log(`Built ${members.length} sites in dist/`);
