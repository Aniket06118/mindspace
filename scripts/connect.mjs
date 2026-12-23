// Makes a new secret key for Claude's connector, saves it to Cloudflare, puts the app online,
// and copies the key so you can paste it into Claude. Running it again replaces the key.
import { execSync, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";

const key = randomBytes(32).toString("base64url");
const put = spawnSync("npx wrangler secret put MCP_KEY", { input: key, shell: true, stdio: ["pipe", "ignore", "inherit"] });
if (put.status !== 0) throw new Error("Could not save the key. Run: npx wrangler login");
console.log("Key saved to Cloudflare.");
execSync("npm run deploy", { stdio: "inherit" });

const copied = process.platform === "win32" && spawnSync("clip", { input: key }).status === 0;
console.log(copied
  ? "\nDone. The key is on your clipboard. Paste it into Claude now, and nowhere else."
  : `\nDone. Paste this key into Claude, and nowhere else:\n${key}`);
