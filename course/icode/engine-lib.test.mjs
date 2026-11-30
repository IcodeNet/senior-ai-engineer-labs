import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { GIT_MISSING, checkoutPin, engineHead, ensureEnginePinned, installedCommit, installPinned, readPin } from "./engine-lib.mjs";

// A fixture engine repository with two commits, and a checkout of it on the first one with its dependencies installed.
function git(cwd, ...args) {
  const result = spawnSync("git", ["-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "-c", "commit.gpgsign=false", ...args], { cwd, encoding: "utf8" });
  if (result.status !== 0) throw new Error(`git ${args.join(" ")}: ${result.stderr}`);
  return result.stdout.trim();
}
const quiet = (cmd, args, cwd) => {
  const result = spawnSync(cmd, args, { cwd, encoding: "utf8" });
  if (result.error) throw result.error;
  if (result.status !== 0) throw Object.assign(new Error(`${cmd} ${args.join(" ")} exited ${result.status}`), { stderr: result.stderr });
};
let installs;
const fakeInstall = (engine) => {
  installs++;
  mkdirSync(join(engine, "node_modules"), { recursive: true });
};

let dir, origin, engine, first, second, pin, lines;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "engine-pin-"));
  origin = join(dir, "origin");
  engine = join(dir, "course", ".icode", "engine");
  git(dir, "init", "--quiet", origin);
  writeFileSync(join(origin, "package.json"), '{"name":"engine","version":"1.0.0"}\n');
  git(origin, "add", "package.json");
  git(origin, "commit", "--quiet", "-m", "first");
  first = git(origin, "rev-parse", "HEAD");
  writeFileSync(join(origin, "package.json"), '{"name":"engine","version":"1.0.1"}\n');
  writeFileSync(join(origin, "cli.mjs"), "export {};\n");
  git(origin, "add", "package.json", "cli.mjs");
  git(origin, "commit", "--quiet", "-m", "second");
  second = git(origin, "rev-parse", "HEAD");
  checkoutPin(engine, { repository: origin, commit: first }, dir, quiet);
  installs = 0;
  installPinned(engine, { commit: first }, false, fakeInstall);
  pin = { repository: origin, commit: second };
  lines = [];
  installs = 0;
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const sync = () => {
  checkoutPin(engine, pin, dir, quiet);
  installPinned(engine, pin, false, fakeInstall);
};
const check = (env = {}, update = sync) => ensureEnginePinned({ engine, pin, env, log: (line) => lines.push(line), update });

describe("engine pin check", () => {
  test("an engine on the pin with its dependencies installed runs without an update", () => {
    pin = { repository: origin, commit: first };
    let updates = 0;
    expect(check({}, () => updates++)).toBe("pinned");
    expect(updates).toBe(0);
    expect(lines).toEqual([]);
  });

  test("an engine on another commit moves to the pin and reinstalls, with one line saying so", () => {
    expect(check()).toBe("updated");
    expect(engineHead(engine)).toBe(second);
    expect(installedCommit(engine)).toBe(second);
    expect(installs).toBe(1);
    expect(lines).toEqual([`Updating the engine to ${second.slice(0, 7)} (pinned in icode/engine.json)…`]);
  });

  test("an engine on the pin with dependencies installed for another commit is reinstalled", () => {
    pin = { repository: origin, commit: first };
    writeFileSync(join(engine, "node_modules", ".icode-installed-commit"), second + "\n");
    expect(check()).toBe("updated");
    expect(installs).toBe(1);
    expect(installedCommit(engine)).toBe(first);
    expect(lines).toEqual([`Installing the engine's dependencies for ${first.slice(0, 7)} (pinned in icode/engine.json)…`]);
  });

  test("an engine on the pin without node_modules is installed", () => {
    pin = { repository: origin, commit: first };
    rmSync(join(engine, "node_modules"), { recursive: true, force: true });
    expect(check()).toBe("updated");
    expect(installs).toBe(1);
    expect(installedCommit(engine)).toBe(first);
  });

  test("a missing engine is cloned at the pin", () => {
    rmSync(engine, { recursive: true, force: true });
    expect(engineHead(engine)).toBeNull();
    expect(check()).toBe("updated");
    expect(engineHead(engine)).toBe(second);
  });

  test("a pinned commit that is already local is checked out without a fetch", () => {
    git(engine, "fetch", "--quiet", "origin", second);
    rmSync(origin, { recursive: true, force: true });
    expect(check()).toBe("updated");
    expect(engineHead(engine)).toBe(second);
  });

  test("a commit the repository does not have stops with the cause and the setup command", () => {
    pin = { repository: origin, commit: "0".repeat(40) };
    expect(() => check()).toThrow(/Could not update the engine to 0000000 .*Fetching the pinned commit failed: the pinned commit or the engine repository cannot be found.*run `npm run setup`/);
    expect(engineHead(engine)).toBe(first);
  });

  test("untracked files in the way stop the update, are kept, and are named as the cause", () => {
    writeFileSync(join(engine, "cli.mjs"), "// my notes\n");
    expect(() => check()).toThrow(/Checking out the pinned commit failed: untracked files in the engine folder are in the way.*run `npm run setup`/);
    expect(engineHead(engine)).toBe(first);
    expect(readFileSync(join(engine, "cli.mjs"), "utf8")).toBe("// my notes\n");
  });

  test("local changes in the engine stop the update and are kept", () => {
    writeFileSync(join(engine, "package.json"), '{"name":"engine","version":"local"}\n');
    let updates = 0;
    expect(() => check({}, () => updates++)).toThrow(/has local changes.*run `npm run setup`/);
    expect(updates).toBe(0);
    expect(engineHead(engine)).toBe(first);
    expect(git(engine, "status", "--porcelain", "--untracked-files=no")).toBe("M package.json");
  });

  test("without git on PATH the check says so, before any update line", () => {
    const path = process.env.PATH;
    process.env.PATH = join(dir, "no-tools");
    try {
      let updates = 0;
      expect(() => check({}, () => updates++)).toThrow(new RegExp(`^${GIT_MISSING}.*npm run setup`));
      expect(updates).toBe(0);
      expect(lines).toEqual([]);
      expect(check({ ICODE_SKIP_ENGINE_CHECK: "1" }, () => updates++)).toBe("skipped");
      expect(lines).toHaveLength(1);
      expect(lines[0]).toMatch(new RegExp(`^Warning: ${GIT_MISSING}`));
    } finally {
      process.env.PATH = path;
    }
  });

  test("ICODE_SKIP_ENGINE_CHECK=1 warns and runs the engine as it is", () => {
    let updates = 0;
    expect(check({ ICODE_SKIP_ENGINE_CHECK: "1" }, () => updates++)).toBe("skipped");
    expect(updates).toBe(0);
    expect(engineHead(engine)).toBe(first);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(new RegExp(`is on ${first.slice(0, 7)}, not ${second.slice(0, 7)},.*npm run setup`));
  });

  test("an ICODE_ENGINE_DIR checkout is not checked", () => {
    let updates = 0;
    expect(check({ ICODE_ENGINE_DIR: engine }, () => updates++)).toBe("external");
    expect(updates).toBe(0);
  });
});

describe("engine.json", () => {
  const write = (value) => {
    const file = join(dir, "engine.json");
    writeFileSync(file, typeof value === "string" ? value : JSON.stringify(value));
    return file;
  };

  test("a full commit hash and a repository are accepted", () => {
    expect(readPin(write({ repository: origin, commit: second }))).toEqual({ repository: origin, commit: second });
  });

  test.each([
    ["a missing commit", { repository: "https://example.invalid/engine.git" }],
    ["a short commit", { repository: "https://example.invalid/engine.git", commit: "35ace53" }],
    ["an option as the commit", { repository: "https://example.invalid/engine.git", commit: "--upload-pack=touch" }],
  ])("%s stops with a clear message", (_, value) => {
    expect(() => readPin(write(value))).toThrow(/"commit" must be a full 40-character lowercase commit hash/);
  });

  test("an option as the repository stops with a clear message", () => {
    expect(() => readPin(write({ repository: "--upload-pack=touch", commit: second }))).toThrow(/"repository" must be a git URL or path/);
  });

  test("a file that is not JSON stops with a clear message", () => {
    expect(() => readPin(write("{"))).toThrow(/cannot be read as JSON/);
    expect(existsSync(join(dir, "engine.json"))).toBe(true);
  });
});
