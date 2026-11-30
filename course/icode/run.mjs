#!/usr/bin/env node
// Runs the pinned Icode Workshop engine against this course.
import { spawnSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const engine = resolve(root, process.env.ICODE_ENGINE_DIR || ".icode/engine");
const command = process.argv[2] || "start";
const pin = JSON.parse(readFileSync(join(root, "icode/engine.json"), "utf8"));

function run(cmd, args, cwd) {
  const result = spawnSync(cmd, args, { cwd, stdio: "inherit", shell: false });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`${cmd} ${args.join(" ")} exited ${result.status}`);
}

if (command === "setup" && !process.env.ICODE_ENGINE_DIR) {
  if (!existsSync(join(engine, ".git"))) {
    mkdirSync(dirname(engine), { recursive: true });
    run("git", ["clone", "--no-checkout", pin.repository, engine], root);
  }
  const head = spawnSync("git", ["rev-parse", "HEAD"], { cwd: engine, encoding: "utf8" }).stdout?.trim();
  if (head !== pin.commit || !existsSync(join(engine, "package.json"))) {
    if (head !== pin.commit) run("git", ["fetch", "--quiet", "origin", pin.commit], engine);
    run("git", ["checkout", "--quiet", "--detach", pin.commit], engine);
  }
}
if (!existsSync(join(engine, "package.json")))
  throw new Error("Run `npm run setup` first, or set ICODE_ENGINE_DIR to an Icode Workshop checkout.");
// Installs the engine's dependencies with the pnpm version the engine declares.
// Corepack is used when present; Node.js releases without Corepack use npx instead.
function installEngine() {
  const declared = JSON.parse(readFileSync(join(engine, "package.json"), "utf8")).packageManager || "pnpm";
  const pnpm = declared.split("+")[0];
  const win = process.platform === "win32";
  const has = (tool) => spawnSync(win ? "cmd.exe" : tool, win ? ["/d", "/s", "/c", `${tool} --version`] : ["--version"], { stdio: "ignore" }).status === 0;
  const args = has("corepack") ? ["corepack", "pnpm"] : ["npx", "--yes", pnpm];
  args.push("install", "--frozen-lockfile");
  if (win) run("cmd.exe", ["/d", "/s", "/c", args.join(" ")], engine);
  else run(args[0], args.slice(1), engine);
}
// The engine is reinstalled whenever the pinned commit differs from the one last installed.
const marker = join(engine, "node_modules", ".icode-installed-commit");
const installed = existsSync(marker) ? readFileSync(marker, "utf8").trim() : null;
if (command === "setup" && (!existsSync(join(engine, "node_modules")) || (!process.env.ICODE_ENGINE_DIR && installed !== pin.commit))) {
  installEngine();
  if (!process.env.ICODE_ENGINE_DIR) writeFileSync(marker, pin.commit + "\n");
}

// The track a command runs in. ICODE_TRACK wins; otherwise the learner's choice (.workshop/track.json); otherwise the
// course default, the first track in course.json, with one line saying how to switch. The default is not saved, so
// the app still offers its track chooser. start, validate and the track commands decide for themselves.
function trackArgs(args) {
  const tracks = JSON.parse(readFileSync(join(root, "course.json"), "utf8")).tracks ?? [];
  if (!tracks.length || ["start", "validate", "track", "tracks"].includes(command)) return [];
  if (args.includes("--track") || args.includes("--all-tracks")) return [];
  if (process.env.ICODE_TRACK) return ["--track", process.env.ICODE_TRACK];
  try {
    const chosen = JSON.parse(readFileSync(join(root, ".workshop", "track.json"), "utf8")).selected;
    if (tracks.some((track) => track.id === chosen)) return [];
  } catch {
    // Nothing chosen yet.
  }
  const fallback = tracks[0].id;
  const others = tracks.filter((track) => track.id !== fallback).map((track) => track.id);
  console.error(`Track: ${fallback} (the course default). To switch, run \`npm run track ${others[0] ?? fallback}\` or use the track chooser in the app.`);
  return ["--track", fallback];
}

const passed = process.argv.slice(2);
const child = spawn(process.execPath, [join(engine, "packages/cli/bin.mjs"), ...passed, ...trackArgs(passed), "--content", root], {
  stdio: "inherit",
});
for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => child.kill(signal));
child.on("exit", (code) => {
  process.exitCode = code ?? 1;
});
