// Keeps the engine checkout on the commit pinned in icode/engine.json (unit-tested in icode/engine-lib.test.mjs).
// `npm run setup` moves the checkout to the pin; every other command checks it first and moves it the same way.
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

export function run(cmd, args, cwd) {
  const result = spawnSync(cmd, args, { cwd, stdio: "inherit", shell: false });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`${cmd} ${args.join(" ")} exited ${result.status}`);
}

/** The commit the engine checkout is on, or null when there is no checkout. */
export function engineHead(engine) {
  if (!existsSync(join(engine, ".git"))) return null;
  const result = spawnSync("git", ["rev-parse", "HEAD"], { cwd: engine, encoding: "utf8" });
  return result.status === 0 ? result.stdout.trim() : null;
}

/** True when tracked files in the engine checkout differ from its commit. */
export function hasLocalChanges(engine) {
  const result = spawnSync("git", ["status", "--porcelain", "--untracked-files=no"], { cwd: engine, encoding: "utf8" });
  return result.status !== 0 || result.stdout.trim() !== "";
}

/** Clones the engine when it is missing, then checks out the pinned commit. */
export function checkoutPin(engine, pin, root, exec = run) {
  if (!existsSync(join(engine, ".git"))) {
    mkdirSync(dirname(engine), { recursive: true });
    exec("git", ["clone", "--no-checkout", pin.repository, engine], root);
  }
  const head = engineHead(engine);
  if (head !== pin.commit || !existsSync(join(engine, "package.json"))) {
    if (head !== pin.commit) exec("git", ["fetch", "--quiet", "origin", pin.commit], engine);
    exec("git", ["checkout", "--quiet", "--detach", pin.commit], engine);
  }
}

// Installs the engine's dependencies with the pnpm version the engine declares.
// Corepack is used when present; Node.js releases without Corepack use npx instead.
export function installEngine(engine, exec = run) {
  const declared = JSON.parse(readFileSync(join(engine, "package.json"), "utf8")).packageManager || "pnpm";
  const pnpm = declared.split("+")[0];
  const win = process.platform === "win32";
  const has = (tool) => spawnSync(win ? "cmd.exe" : tool, win ? ["/d", "/s", "/c", `${tool} --version`] : ["--version"], { stdio: "ignore" }).status === 0;
  const args = has("corepack") ? ["corepack", "pnpm"] : ["npx", "--yes", pnpm];
  args.push("install", "--frozen-lockfile");
  if (win) exec("cmd.exe", ["/d", "/s", "/c", args.join(" ")], engine);
  else exec(args[0], args.slice(1), engine);
}

// The engine is reinstalled whenever the pinned commit differs from the one last installed. A checkout from
// ICODE_ENGINE_DIR (external) is installed only when it has no node_modules, and gets no marker.
export function installPinned(engine, pin, external = false, install = installEngine) {
  const marker = join(engine, "node_modules", ".icode-installed-commit");
  const installed = existsSync(marker) ? readFileSync(marker, "utf8").trim() : null;
  if (!existsSync(join(engine, "node_modules")) || (!external && installed !== pin.commit)) {
    install(engine);
    if (!external) writeFileSync(marker, pin.commit + "\n");
  }
}

/** The steps `npm run setup` runs to put the engine on the pin. */
export function syncEngine(engine, pin, root) {
  checkoutPin(engine, pin, root);
  installPinned(engine, pin);
}

/**
 * Checks that the engine checkout is on the pinned commit before a command runs it, and moves it there when it is not.
 * Returns "external" (ICODE_ENGINE_DIR is set), "pinned", "skipped" (ICODE_SKIP_ENGINE_CHECK=1) or "updated";
 * throws with the next step when the engine cannot be moved. Local changes in the checkout are never discarded.
 */
export function ensureEnginePinned({ engine, pin, env = process.env, log = console.error, update }) {
  if (env.ICODE_ENGINE_DIR) return "external";
  const head = engineHead(engine);
  if (head === pin.commit && existsSync(join(engine, "package.json"))) return "pinned";
  const short = pin.commit.slice(0, 7);
  const found = head ? `is on ${head.slice(0, 7)}` : "is missing";
  if (env.ICODE_SKIP_ENGINE_CHECK === "1") {
    log(`Warning: the engine in ${engine} ${found}, not ${short} (pinned in icode/engine.json). ICODE_SKIP_ENGINE_CHECK=1 is set, so it runs as it is; \`npm run setup\` moves it to the pin.`);
    return "skipped";
  }
  if (head && hasLocalChanges(engine))
    throw new Error(`The engine in ${engine} ${found}, not ${short} (pinned in icode/engine.json), and has local changes, so it is left as it is. Keep or stash those changes, then run \`npm run setup\`.`);
  log(`Updating the engine to ${short} (pinned in icode/engine.json)…`);
  try {
    update();
  } catch (error) {
    throw new Error(`Could not update the engine to ${short} (pinned in icode/engine.json): ${error.message}. Run \`npm run setup\` once you are online, or set ICODE_SKIP_ENGINE_CHECK=1 to run the engine you have.`);
  }
  return "updated";
}
