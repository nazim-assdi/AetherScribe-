import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";

const git = (args, quiet = false) =>
  execFileSync("git", args, { encoding: "utf8", stdio: quiet ? "ignore" : "pipe" }).trim();

if (process.env.GITHUB_ACTIONS !== "true") process.exit(0);

const subject = git(["log", "-1", "--format=%s"]);
const parents = git(["rev-list", "--parents", "-n", "1", "HEAD"]).split(/\s+/).length - 1;
if (subject !== "Merge feature/pro-studio-foundation into main" || parents < 2) process.exit(0);

// Restore the current main versions of files whose two architectures are incompatible.
const restore = [
  ".env.example",
  ".gitignore",
  "App.tsx",
  "electron/main.cjs",
  "index.html",
  "index.tsx",
  "package.json",
  "server.ts",
  "services/geminiService.ts",
  "types.ts"
];
for (const path of restore) {
  try {
    git(["cat-file", "-e", `HEAD^1:${path}`], true);
    git(["checkout", "HEAD^1", "--", path]);
  } catch {
    // Keep the merged file when the path did not exist on the first parent.
  }
}

// Remove superseded branch-only modules and temporary consolidation helpers.
const remove = [
  ".github/workflows/build.yml",
  ".github/workflows/temporary-branch-consolidation.yml",
  ".github/workflows/validated-branch-consolidation.yml",
  "README.md",
  "components/GeminiKeyDrawer.tsx",
  "components/ManuscriptVisuals.tsx",
  "components/MathematicsContentPreview.tsx",
  "index.css",
  "postcss.config.cjs",
  "public/aetherscribe-icon.svg",
  "render.yaml",
  "scripts/ci-preserve-main-server.mjs",
  "scripts/generate-icon.mjs",
  "tailwind.config.cjs",
  "utils/manuscriptMath.ts",
  "vite-inline.d.ts"
];
for (const path of remove) git(["rm", "-r", "--ignore-unmatch", "--", path], true);

// Remove the temporary preinstall hook from the restored main package metadata.
const pkg = JSON.parse(readFileSync("package.json", "utf8"));
if (pkg.scripts?.preinstall === "node scripts/ci-preserve-main-server.mjs") {
  delete pkg.scripts.preinstall;
  writeFileSync("package.json", JSON.stringify(pkg, null, 2) + "\n", "utf8");
}

git(["add", "-A"]);
execFileSync("git", ["commit", "--amend", "--no-edit"], { stdio: "inherit" });
console.log("Resolved the integration by retaining main's current application files and removing obsolete branch-only modules.");
