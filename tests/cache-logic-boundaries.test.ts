import "reflect-metadata";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { Container } from "inversify";
import { TextVo } from "../core/entities/vo/index.ts";
import { DI_TYPES } from "../src/DITypes.ts";
import { CacheLogic } from "../src/logic/implement/CacheLogic.ts";
import type { ICacheLogic } from "../src/logic/interfaces/ICacheLogic.ts";

function resolveCacheLogic(): ICacheLogic {
  const c = new Container();
  c.bind<ICacheLogic>(DI_TYPES.CacheLogic).to(CacheLogic).inSingletonScope();
  return c.get<ICacheLogic>(DI_TYPES.CacheLogic);
}

const logic = resolveCacheLogic();

type PlainInput = {
  existingLockfiles?: string[];
  lockfileHash?: string;
  packageManager?: string;
  date?: string;
  nodeMajor?: string;
};
const opt = (v: string | undefined) => (v === undefined ? null : new TextVo(v));
const compute = (over: PlainInput = {}) =>
  logic.computeCacheOutputs({
    homeDir: new TextVo("/h"),
    platform: new TextVo("linux"),
    arch: new TextVo("x64"),
    nodeMajor: new TextVo(over.nodeMajor ?? "24"),
    npmCacheDir: null,
    pnpmHome: null,
    existingLockfiles: (over.existingLockfiles ?? []).map((f) => new TextVo(f)),
    packageManager: opt(over.packageManager),
    lockfileHash: opt(over.lockfileHash),
    date: opt(over.date),
  });

describe("CacheLogic.formatIsoWeekBucket (ISO 8601 year-boundary)", () => {
  const cases: ReadonlyArray<readonly [string, string]> = [
    ["2020-12-31T00:00:00Z", "2020-W53"],
    ["2021-01-01T00:00:00Z", "2020-W53"],
    ["2021-01-03T23:59:59Z", "2020-W53"],
    ["2021-01-04T00:00:00Z", "2021-W01"],
    ["2024-12-29T00:00:00Z", "2024-W52"],
    ["2024-12-30T00:00:00Z", "2025-W01"],
    ["2025-01-01T00:00:00Z", "2025-W01"],
    ["2025-12-29T00:00:00Z", "2026-W01"],
    ["2026-12-06T00:00:00Z", "2026-W49"],
    ["2026-12-07T00:00:00Z", "2026-W50"],
    ["2026-12-31T00:00:00Z", "2026-W53"],
    ["2027-01-01T00:00:00Z", "2026-W53"],
    ["2027-01-03T00:00:00Z", "2026-W53"],
    ["2027-01-04T00:00:00Z", "2027-W01"],
  ];
  for (const [iso, expected] of cases) {
    it(`returns ${expected} for ${iso}`, () => {
      assert.equal(logic.formatIsoWeekBucket(new Date(iso)), expected);
    });
  }

  it("uses the ISO year rather than the calendar year", () => {
    assert.equal(
      logic.formatIsoWeekBucket(new Date("2021-01-01T00:00:00Z")),
      "2020-W53",
    );
    assert.equal(
      logic.formatIsoWeekBucket(new Date("2024-12-30T00:00:00Z")),
      "2025-W01",
    );
  });

  it("switches weeks between Sunday and Monday", () => {
    assert.notEqual(
      logic.formatIsoWeekBucket(new Date("2026-12-06T00:00:00Z")),
      logic.formatIsoWeekBucket(new Date("2026-12-07T00:00:00Z")),
    );
  });

  it("evaluates the date in UTC rather than local time", () => {
    assert.equal(
      logic.formatIsoWeekBucket(new Date("2021-01-04T08:00:00+09:00")),
      "2020-W53",
    );
  });
});

describe("CacheLogic.computeCacheOutputs (disable conditions and key layout)", () => {
  it("disables pm-* outputs but keeps Claude cache enabled when no lockfile exists", () => {
    const out = compute({
      existingLockfiles: [],
      lockfileHash: "abc",
    });
    assert.equal(out["pm-enabled"], "false");
    assert.equal(out["pm-paths"], "");
    assert.equal(out["pm-key"], "");
    assert.equal(out["pm-restore-key"], "");
    assert.equal(out["claude-enabled"], "true");
  });

  it("disables pm-* outputs when lockfileHash is omitted", () => {
    const out = compute({
      existingLockfiles: ["pnpm-lock.yaml"],
    });
    assert.equal(out["pm-enabled"], "false");
    assert.equal(out["pm-key"], "");
  });

  it("disables pm-* outputs when lockfileHash is an empty string", () => {
    const out = compute({
      existingLockfiles: ["pnpm-lock.yaml"],
      lockfileHash: "",
    });
    assert.equal(out["pm-enabled"], "false");
    assert.equal(out["pm-key"], "");
  });

  it("builds pnpm keys and store paths when lockfile and hash are present", () => {
    const out = compute({
      existingLockfiles: ["pnpm-lock.yaml"],
      lockfileHash: "abc",
    });
    assert.equal(out["pm-enabled"], "true");
    assert.equal(out["pm-key"], "toheros-pm-linux-pnpm-abc");
    assert.equal(out["pm-restore-key"], "toheros-pm-linux-pnpm-");
    assert.deepEqual(out["pm-paths"]?.split("\n"), [
      "/h/.local/share/pnpm/store",
      "/h/.cache/node/corepack",
    ]);
  });

  it("embeds the ISO week bucket in claude-key and sets claude-prefix", () => {
    const out = compute({
      date: "2026-12-31T00:00:00Z",
    });
    assert.equal(
      out["claude-key"],
      "toheros-claude-cli-linux-x64-node24-2026-W53",
    );
    assert.equal(out["claude-prefix"], "/h/.cache/toheros/claude-cli");
  });

  it("only invalidates claude-key on ISO week change across the year boundary", () => {
    const keyAt = (iso: string): string | undefined =>
      compute({ date: iso })["claude-key"];
    assert.equal(keyAt("2027-01-03T00:00:00Z"), keyAt("2026-12-31T00:00:00Z"));
    assert.equal(
      keyAt("2027-01-04T00:00:00Z"),
      "toheros-claude-cli-linux-x64-node24-2027-W01",
    );
  });

  it("falls back to node24 when nodeMajor is empty", () => {
    const out = compute({
      nodeMajor: "",
      date: "2026-12-31T00:00:00Z",
    });
    assert.match(out["claude-key"] ?? "", /-node24-/);
  });
});
