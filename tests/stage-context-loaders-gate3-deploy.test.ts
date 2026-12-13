import "reflect-metadata";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { RepositorySlug } from "../core/entities/vo/index.ts";
import { DI_TYPES } from "../src/DITypes.ts";
import { buildBaseContainer } from "../src/di.config.ts";
import { DeployAndDiscoverContextLoader } from "../src/router/implement/stages/DeployAndDiscoverContextLoader.ts";

const repo = new RepositorySlug("owner/repo");

describe("DeployAndDiscoverContextLoader", () => {
  it("discoverOnly では release 対象を取得せず、SSH 設定を env から組み立てる", async () => {
    const calls: unknown[] = [];
    const l = new DeployAndDiscoverContextLoader(
      {
        repo: () => repo,
        loadConfig: () => ({ aiLabel: { getValue: () => "AI" } }),
        readEventPayload: () => null,
        runUrl: () => "http://run",
      } as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {
        listByLabels: async (_r: unknown, q: unknown) => {
          calls.push(q);
          return [];
        },
      } as never,
      {
        STAGE_DISCOVER_ONLY: "true",
        DEPLOY_SSH_HOST: "h",
        DEPLOY_SSH_KEY: "k",
        DEPLOY_SSH_COMMAND: "c",
      },
    );
    const ctx = await l.load();
    assert.equal(ctx.discoverOnly, true);
    assert.equal(ctx.releaseTargets.length, 0);
    assert.equal(calls.length, 2);
    assert.equal(ctx.sshDeploy?.user?.getValue(), "ubuntu");
    assert.equal(ctx.runUrl, "http://run");
  });
});

describe("Stage Loader DI 登録 (auto-merge-gate3 / deploy-and-discover)", () => {
  it("2 Loader がコンテナに登録されている", () => {
    const c = buildBaseContainer({});
    assert.ok(c.isBound(DI_TYPES.AutoMergeGate3ContextLoader));
    assert.ok(c.isBound(DI_TYPES.DeployAndDiscoverContextLoader));
  });
});
