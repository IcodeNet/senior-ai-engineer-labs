import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { checkoutPin, engineHead, ensureEnginePinned } from "./engine-lib.mjs";

// A fixture engine repository with two commits, and a checkout of it on the first one.
function git(cwd, ...args) {
  const result = spawnSync("git", ["-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "-c", "commit.gpgsign=false", ...args], { cwd, encoding: "utf8" });
  if (result.status !== 0) throw new Error(`git ${args.join(" ")}: ${result.stderr}`);
  return result.stdout.trim();
}
const quiet = (cmd, args, cwd) => {
  const result = spawnSync(cmd, args, { cwd, encoding: "utf8" });
  if (result.status !== 0) throw new Error(`${cmd} ${args.join(" ")} exited ${result.status}`);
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
  git(origin, "commit", "--quiet", "-am", "second");
  second = git(origin, "rev-parse", "HEAD");
  checkoutPin(engine, { repository: origin, commit: first }, dir, quiet);
  pin = { repository: origin, commit: second };
  lines = [];
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const check = (env = {}, update = () => checkoutPin(engine, pin, dir, quiet)) =>
  ensureEnginePinned({ engine, pin, env, log: (line) => lines.push(line), update });

describe("engine pin check", () => {
  test("an engine on the pin runs without an update", () => {
    pin = { repository: origin, commit: first };
    let updates = 0;
    expect(check({}, () => updates++)).toBe("pinned");
    expect(updates).toBe(0);
    expect(lines).toEqual([]);
  });

  test("an engine on another commit moves to the pin with one line saying so", () => {
    expect(check()).toBe("updated");
    expect(engineHead(engine)).toBe(second);
    expect(lines).toEqual([`Updating the engine to ${second.slice(0, 7)} (pinned in icode/engine.json)…`]);
  });

  test("a missing engine is cloned at the pin", () => {
    rmSync(engine, { recursive: true, force: true });
    expect(engineHead(engine)).toBeNull();
    expect(check()).toBe("updated");
    expect(engineHead(engine)).toBe(second);
  });

  test("a failed update stops with the setup command and leaves the engine where it is", () => {
    pin = { repository: join(dir, "unreachable"), commit: "0".repeat(40) };
    expect(() => check()).toThrow(/Could not update the engine to 0000000 .*Run `npm run setup`/);
    expect(engineHead(engine)).toBe(first);
  });

  test("local changes in the engine stop the update and are kept", () => {
    writeFileSync(join(engine, "package.json"), '{"name":"engine","version":"local"}\n');
    let updates = 0;
    expect(() => check({}, () => updates++)).toThrow(/has local changes.*run `npm run setup`/);
    expect(updates).toBe(0);
    expect(engineHead(engine)).toBe(first);
    expect(git(engine, "status", "--porcelain")).toBe("M package.json");
  });

  test("ICODE_SKIP_ENGINE_CHECK=1 warns and runs the engine as it is", () => {
    let updates = 0;
    expect(check({ ICODE_SKIP_ENGINE_CHECK: "1" }, () => updates++)).toBe("skipped");
    expect(updates).toBe(0);
    expect(engineHead(engine)).toBe(first);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(new RegExp(`is on ${first.slice(0, 7)}, not ${second.slice(0, 7)}.*npm run setup`));
  });

  test("an ICODE_ENGINE_DIR checkout is not checked", () => {
    let updates = 0;
    expect(check({ ICODE_ENGINE_DIR: engine }, () => updates++)).toBe("external");
    expect(updates).toBe(0);
  });
});
