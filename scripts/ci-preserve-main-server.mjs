import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";

const run = (args) => execFileSync("git", args, { encoding: "utf8" }).trim();

if (process.env.GITHUB_ACTIONS !== "true") {
  process.exit(0);
}

const subject = run(["log", "-1", "--format=%s"]);
const parentCount = run(["rev-list", "--parents", "-n", "1", "HEAD"]).split(/\s+/).length - 1;

// This repair is restricted to the one deliberate branch-consolidation merge.
// Keep the current main API server because the two server generations have
// incompatible request and API-key contracts.
if (subject !== "Merge feature/pro-studio-foundation into main" || parentCount < 2) {
  process.exit(0);
}

const mainServer = execFileSync("git", ["show", "HEAD^1:server.ts"], { encoding: "utf8" });
writeFileSync("server.ts", mainServer, "utf8");
execFileSync("git", ["add", "server.ts"], { stdio: "inherit" });
execFileSync("git", ["commit", "--amend", "--no-edit"], { stdio: "inherit" });
console.log("Preserved main/server.ts in the branch merge commit.");
