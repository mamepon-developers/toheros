import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { BranchLogic } from "../src/logic/implement/BranchLogic.ts";
import { ConfigLogic } from "../src/logic/implement/ConfigLogic.ts";
import { RouterConfigSource } from "../src/router/implement/shared/RouterConfigSource.ts";

const make = (
  env: NodeJS.ProcessEnv,
  capture: (cmd: string) => string = (_cmd) => {
    throw new Error("no git");
  },
) => {
  const cmds: string[] = [];
  const shell = {
    capture: (cmd: string) => {
      cmds.push(cmd);
      return capture(cmd);
    },
  };
  const source = new RouterConfigSource(
    new ConfigLogic(new BranchLogic()),
    shell as never,
    {} as never,
    {} as never,
    env,
  );
  return { source, cmds };
};

const ev = {
  pullRequest: {
    pullRequestNumber: { getValue: () => 5 },
    baseBranch: { getValue: () => "main" },
  },
} as never;
const repo = { getValue: () => "o/r" } as never;

describe("RouterConfigSource", () => {
  it("STAGE_CONFIG_PATH のローカルファイルを読み込み正規化する", () => {
    const dir = mkdtempSync(join(tmpdir(), "rcs-"));
    const p = join(dir, "c.json");
    writeFileSync(p, JSON.stringify({ aiLabel: "X" }));
    const { source } = make({ STAGE_CONFIG_PATH: p });
    assert.equal(source.loadConfig().aiLabel.getValue(), "X");
  });
  it("ファイルが無い場合は既定値で補完する", () => {
    const { source } = make({ STAGE_CONFIG_PATH: "/nonexistent/x.json" });
    const def = source.normalizeRawConfig({});
    assert.equal(
      source.loadConfig().aiLabel.getValue(),
      def.aiLabel.getValue(),
    );
  });
  it("PR 系ステージはベースブランチから git fetch + git show で読む", async () => {
    const { source, cmds } = make(
      { STAGE_CONFIG_PATH: "./cfg.json", STAGE_PR_NUMBER: "5" },
      () => JSON.stringify({ aiLabel: "BASE" }),
    );
    const cfg = await source.loadPrStageConfig(repo, ev);
    assert.equal(cfg.aiLabel.getValue(), "BASE");
    assert.match(
      cmds[0],
      /git fetch .*origin 'main' && git show 'FETCH_HEAD:cfg\.json'/,
    );
  });
  it("ベースブランチ読込失敗時は既定値にフォールバックする", async () => {
    const { source } = make({ STAGE_PR_NUMBER: "5" });
    const orig = console.warn;
    console.warn = () => {};
    try {
      const cfg = await source.loadPrStageConfig(repo, ev);
      assert.equal(
        cfg.aiLabel.getValue(),
        source.normalizeRawConfig({}).aiLabel.getValue(),
      );
    } finally {
      console.warn = orig;
    }
  });
  it("commitAuthor は GH_APP_SLUG があれば bot 名義になる", () => {
    const { source } = make({ GH_APP_SLUG: "app" });
    assert.equal(source.commitAuthor().name.getValue(), "app[bot]");
  });
});
