// Creates .dev.vars (git-ignored) with throwaway secrets, and the local database.
import { execSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { makeVapidKeys } from "./keys.mjs";

if (!existsSync(".dev.vars")) {
  const k = await makeVapidKeys();
  writeFileSync(".dev.vars",
    `APP_PASSWORD=${randomBytes(12).toString("base64url")}\nVAPID_PUBLIC_KEY=${k.publicKey}\nVAPID_PRIVATE_KEY=${k.privateKey}\n`);
  console.log("Created .dev.vars. The local password is in that file.");
}
if (!readFileSync(".dev.vars", "utf8").includes("MCP_KEY=")) {
  appendFileSync(".dev.vars", `MCP_KEY=${randomBytes(32).toString("base64url")}\n`);
}
execSync("npx wrangler d1 migrations apply DB --local", { stdio: "inherit" });
