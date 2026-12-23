// First-time deploy to your own Cloudflare account. Safe to run again.
import { execSync, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { makeVapidKeys } from "./keys.mjs";

const PLACEHOLDER = "00000000-0000-0000-0000-000000000000";
const run = (cmd) => execSync(`npx wrangler ${cmd}`, { stdio: "inherit" });
const read = (cmd) => execSync(`npx wrangler ${cmd}`, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
const step = (s) => console.log(`\n=== ${s}`);
const putSecret = (name, value) => {
  const r = spawnSync(`npx wrangler secret put ${name}`, { input: value, shell: true, stdio: ["pipe", "ignore", "inherit"] });
  if (r.status !== 0) throw new Error(`Could not save ${name}`);
};

step("1/5 Cloudflare login");
let loggedIn = false;
try { loggedIn = JSON.parse(read("whoami --json")).loggedIn === true; } catch {}
if (!loggedIn) run("login");

step("2/5 Database");
const config = readFileSync("wrangler.jsonc", "utf8");
if (config.includes(PLACEHOLDER)) {
  const find = () => JSON.parse(read("d1 list --json")).find((d) => d.name === "mindspace")?.uuid;
  let id = find();
  if (!id) { run("d1 create mindspace --location apac --update-config=false"); id = find(); }
  if (!id) throw new Error("The database was not created.");
  writeFileSync("wrangler.jsonc", config.replace(PLACEHOLDER, id));
}
run("d1 migrations apply DB --remote");

step("3/5 Secrets");
let have = [];
try { have = JSON.parse(read("secret list --format json")).map((s) => s.name); } catch {}
// Changing these keys later would disconnect every device, so they are only made once.
if (!have.includes("VAPID_PUBLIC_KEY") || !have.includes("VAPID_PRIVATE_KEY")) {
  const k = await makeVapidKeys();
  putSecret("VAPID_PUBLIC_KEY", k.publicKey);
  putSecret("VAPID_PRIVATE_KEY", k.privateKey);
  console.log("Notification keys saved.");
}
// A placeholder nobody knows. "npm run connect" replaces it with one you can paste into Claude.
if (!have.includes("MCP_KEY")) putSecret("MCP_KEY", randomBytes(32).toString("base64url"));
if (!have.includes("APP_PASSWORD")) {
  console.log("Choose your MindSpace password: at least 12 characters, not used anywhere else.");
  run("secret put APP_PASSWORD");
}

step("4/5 Deploy");
run("deploy");

step("5/5 Done. Open the https address above on your phone, in Chrome.");
