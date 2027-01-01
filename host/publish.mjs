// Builds the public site from site/, start/ and fair/, and publishes it to Cloudflare:
//   node host/publish.mjs          publish what is committed, numbered <version>.<commits>
//   node host/publish.mjs --local  run it on this computer, at http://127.0.0.1:8787/
import { cp, readFile, rm } from "node:fs/promises";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const local = process.argv.includes("--local");
const git = (...args) => spawnSync("git", args, { cwd: root, encoding: "utf8", windowsHide: true }).stdout.trim();

if (!local && git("status", "--porcelain")) { console.error("Commit first: the number on the page names a commit."); process.exit(1); }
const { version } = JSON.parse(await readFile(path.join(root, "package.json"), "utf8"));
const number = local ? "local" : `${version.replace(/\.0$/, "")}.${git("rev-list", "--count", "HEAD")}`;

const out = path.join(root, "dist-host");
await rm(out, { recursive: true, force: true });
await cp(path.join(root, "core/rules.js"), path.join(out, "core/rules.js"));
for (const folder of ["site", "start", "fair"]) await cp(path.join(root, folder), path.join(out, folder), { recursive: true });

const run = spawnSync(`npx wrangler ${local ? "dev --ip 127.0.0.1 --port 8787" : "deploy"} --var VERSION:${number}`, { cwd: root, stdio: "inherit", shell: true, windowsHide: true });
if (!run.status) console.log(`Version ${number}`);
process.exitCode = run.status ?? 1;
