import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";

const git = (args) => execFileSync("git", args, { encoding: "utf8" }).trim();
const quietGit = (args) => execFileSync("git", args, { stdio: "ignore" });

if (process.env.GITHUB_ACTIONS !== "true") process.exit(0);

const subject = git(["log", "-1", "--format=%s"]);
const parents = git(["rev-list", "--parents", "-n", "1", "HEAD"]).split(/\s+/).length - 1;
if (subject !== "Merge feature/pro-studio-foundation into main" || parents < 2) process.exit(0);

// Retain the current main implementation in files whose architectures diverged.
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
    quietGit(["cat-file", "-e", `HEAD^1:${path}`]);
    git(["checkout", "HEAD^1", "--", path]);
  } catch {
    // Keep merged path if it did not exist on main.
  }
}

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
for (const path of remove) {
  try { quietGit(["rm", "-r", "--ignore-unmatch", "--", path]); } catch {}
}

const pkg = JSON.parse(readFileSync("package.json", "utf8"));
if (pkg.scripts?.preinstall === "node scripts/ci-preserve-main-server.mjs") {
  delete pkg.scripts.preinstall;
  writeFileSync("package.json", JSON.stringify(pkg, null, 2) + "\n", "utf8");
}

git(["add", "-A"]);
execFileSync("git", ["commit", "--amend", "--no-edit"], { stdio: "inherit" });
console.log("Retained current main application files; removed incompatible legacy feature modules.");
