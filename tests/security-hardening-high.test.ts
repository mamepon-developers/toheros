import "reflect-metadata";
import assert from "node:assert/strict";
import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname } from "node:path";
import { describe, it } from "node:test";
import type { ShellOptions } from "../core/entities/utility/index.ts";
import {
  ShellExecutor,
  withPrivateTempFiles,
} from "../core/entities/utility/index.ts";
import { RepositorySlug, TextVo } from "../core/entities/vo/index.ts";
import { DI_TYPES } from "../src/DITypes.ts";
import { createContainer } from "../src/di.config.ts";
import type { IAdvanceParentProjectHandler } from "../src/handler/interfaces/IAdvanceParentProjectHandler.ts";
import type { IDeployAndDiscoverHandler } from "../src/handler/interfaces/IDeployAndDiscoverHandler.ts";
import type { IConfigLogic } from "../src/logic/interfaces/IConfigLogic.ts";
import type { IIssuePresenter } from "../src/presenter/interfaces/IIssuePresenter.ts";
import type { IKanbanPresenter } from "../src/presenter/interfaces/IKanbanPresenter.ts";
import type { IClaudeRepository } from "../src/repository/interfaces/IClaudeRepository.ts";
import { createDeployAndDiscoverContext } from "./helpers/mocks.ts";

describe("Security (H3): private temp files for secrets", () => {
  it("writes files with 0600 inside a 0700 dir and removes them afterwards", () => {
    let seen: { key?: string; known_hosts?: string } = {};
    const out = withPrivateTempFiles(
      {
        key: "PRIVATE",
        known_hosts: "host ssh-ed25519 AAAA",
        unused: undefined,
      },
      (paths) => {
        seen = paths;
        assert.equal(readFileSync(paths.key ?? "", "utf8"), "PRIVATE\n");
        assert.equal(statSync(paths.key ?? "").mode & 0o777, 0o600);
        assert.equal(statSync(dirname(paths.key ?? "")).mode & 0o777, 0o700);
        assert.equal("unused" in paths, false);
        return 42;
      },
    );
    assert.equal(out, 42);
    assert.equal(existsSync(seen.key ?? ""), false);
    assert.equal(existsSync(seen.known_hosts ?? ""), false);
  });

  it("removes files even when the callback throws", () => {
    let keyPath = "";
    assert.throws(() =>
      withPrivateTempFiles({ key: "K" }, (paths) => {
        keyPath = paths.key ?? "";
        throw new Error("boom");
      }),
    );
    assert.ok(keyPath);
    assert.equal(existsSync(keyPath), false);
  });

  it("runUntrusted strips secrets from the command env", () => {
    const prev = {
      GH_TOKEN: process.env.GH_TOKEN,
      DEPLOY_SSH_KEY: process.env.DEPLOY_SSH_KEY,
    };
    process.env.GH_TOKEN = "ghs_secret";
    process.env.DEPLOY_SSH_KEY = "-----BEGIN";
    let env: NodeJS.ProcessEnv | undefined;
    try {
      new ShellExecutor({
        runFn: (_c, o) => {
          env = o?.env;
        },
        captureFn: () => "",
      }).runUntrusted("bash smoke.sh");
    } finally {
      for (const [k, v] of Object.entries(prev))
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
    }
    assert.ok(env);
    assert.equal(env?.GH_TOKEN, undefined);
    assert.equal(env?.DEPLOY_SSH_KEY, undefined);
    assert.ok(env?.PATH);
  });
});

describe("Security (H3): DeployAndDiscoverHandler SSH deploy", () => {
  const setup = () => {
    const runs: Array<{
      cmd: string;
      opts?: ShellOptions;
      keyExisted?: boolean;
    }> = [];
    const c = createContainer({});
    c.rebind<IClaudeRepository>(DI_TYPES.ClaudeRepository).toConstantValue({
      extractJson: <T>(s: string) => JSON.parse(s) as T,
      runJson: async <T>() => ({}) as T,
      runAgent: async () => {},
    } as unknown as IClaudeRepository);
    c.rebind<IIssuePresenter>(DI_TYPES.IssuePresenter).toConstantValue({
      postComment: async () => {},
      postWaitComment: async () => {},
      closeIssue: async () => {},
    } as unknown as IIssuePresenter);
    c.rebind<IKanbanPresenter>(DI_TYPES.KanbanPresenter).toConstantValue({
      async ensureLabel() {},
      async syncIssueLabels() {},
    } as unknown as IKanbanPresenter);
    c.rebind<IAdvanceParentProjectHandler>(
      DI_TYPES.AdvanceParentProjectHandler,
    ).toConstantValue({
      handle: async () => ({ success: true, data: null }),
    } as unknown as IAdvanceParentProjectHandler);
    c.rebind(DI_TYPES.ShellExecutor).toConstantValue(
      new ShellExecutor({
        runFn: (cmd, opts) => {
          const key = cmd.match(/ssh -i '([^']+)'/)?.[1];
          runs.push({
            cmd,
            opts,
            keyExisted: key ? existsSync(key) : undefined,
          });
        },
        captureFn: () => "",
      }),
    );
    const config = c.get<IConfigLogic>(DI_TYPES.ConfigLogic).normalizeConfig({
      commands: { smokeTest: "bash smoke.sh" },
      loop: { enabled: false },
    });
    const handler = c.get<IDeployAndDiscoverHandler>(
      DI_TYPES.DeployAndDiscoverHandler,
    );
    return { runs, config, handler };
  };
  const base = (config: ReturnType<typeof setup>["config"]) =>
    createDeployAndDiscoverContext({
      repository: new RepositorySlug("mamepon-developers/toheros"),
      config,
      discoverOnly: false,
      releaseTargets: [],
      openAiBacklogCount: 0,
      recentIssueTitles: [],
    });

  it("verifies the host key strictly when known_hosts is provided and deletes the key afterwards", async () => {
    const { runs, config, handler } = setup();
    const res = await handler.handle({
      ...base(config),
      sshDeploy: {
        host: new TextVo("prod.example.com"),
        user: new TextVo("deploy"),
        privateKey: new TextVo("-----BEGIN OPENSSH PRIVATE KEY-----"),
        knownHosts: new TextVo("prod.example.com ssh-ed25519 AAAA"),
        command: new TextVo("./deploy.sh"),
      },
    });
    assert.equal(res.success, true);
    const smoke = runs.find((r) => r.cmd === "bash smoke.sh");
    assert.ok(smoke, "smoke test must run");
    assert.ok(smoke?.opts?.env, "smoke test must run with a sanitized env");
    const ssh = runs.find((r) => r.cmd.startsWith("ssh "));
    assert.ok(ssh);
    assert.match(ssh?.cmd ?? "", /StrictHostKeyChecking=yes/);
    assert.match(ssh?.cmd ?? "", /UserKnownHostsFile=/);
    assert.equal(ssh?.keyExisted, true, "key file exists during ssh");
    const keyPath = ssh?.cmd.match(/ssh -i '([^']+)'/)?.[1] ?? "";
    assert.equal(existsSync(keyPath), false, "key file removed after ssh");
  });

  it("falls back to accept-new (with a warning) when known_hosts is missing", async () => {
    const { runs, config, handler } = setup();
    await handler.handle({
      ...base(config),
      sshDeploy: {
        host: new TextVo("prod.example.com"),
        privateKey: new TextVo("KEY"),
        command: new TextVo("./deploy.sh"),
      },
    });
    const ssh = runs.find((r) => r.cmd.startsWith("ssh "));
    assert.match(ssh?.cmd ?? "", /StrictHostKeyChecking=accept-new/);
    assert.doesNotMatch(ssh?.cmd ?? "", /UserKnownHostsFile/);
  });
});
