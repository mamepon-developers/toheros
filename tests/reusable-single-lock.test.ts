import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import {
  expandLocalCompositeSteps,
  parseWorkflowYaml,
  validateThreeJobWorkflowIsolation,
  type YamlObject,
} from "./helpers/workflow-yaml-parser.ts";

const REPO_ROOT = join(import.meta.dirname, "..");
const WORKFLOWS_DIR = join(REPO_ROOT, ".github", "workflows");
const gha = (inner: string) => `${"$"}{{ ${inner} }}`;

type ConcurrencySpec = {
  readonly group?: string;
  readonly "cancel-in-progress"?: boolean;
};

type JobWithConcurrency = {
  readonly concurrency?: ConcurrencySpec;
  readonly needs?: string | readonly string[];
  readonly if?: string;
  readonly permissions?: Readonly<Record<string, string>>;
  readonly outputs?: Readonly<Record<string, string>>;
  readonly steps?: readonly {
    readonly id?: string;
    readonly if?: string;
    readonly uses?: string;
    readonly with?: Readonly<Record<string, unknown>>;
  }[];
};

function readReusable(file: string): {
  readonly raw: YamlObject;
  readonly jobs: Readonly<Record<string, JobWithConcurrency>>;
} {
  const src = readFileSync(join(WORKFLOWS_DIR, file), "utf8");
  const parsed = parseWorkflowYaml(src) as unknown as YamlObject;
  return {
    raw: parsed,
    jobs: (parsed.jobs ?? {}) as unknown as Readonly<
      Record<string, JobWithConcurrency>
    >,
  };
}

describe("reusable-*.yml 単一ロック設計 (#734)", () => {
  const allReusable = readdirSync(WORKFLOWS_DIR)
    .filter((f) => /^reusable-.*\.yml$/.test(f))
    .sort();

  it("全 10 本でワークフローレベルの concurrency を持たず、設定された全ジョブ concurrency が cancel-in-progress: false である", () => {
    assert.equal(allReusable.length, 10);
    for (const file of allReusable) {
      const { raw, jobs } = readReusable(file);
      assert.equal(
        "concurrency" in raw,
        false,
        `${file} must not declare workflow-level concurrency`,
      );
      for (const [jobId, job] of Object.entries(jobs)) {
        if (!job.concurrency) continue;
        assert.equal(
          job.concurrency["cancel-in-progress"],
          false,
          `${file} job "${jobId}" must set cancel-in-progress: false`,
        );
        assert.ok(
          typeof job.concurrency.group === "string" &&
            job.concurrency.group.length > 0,
          `${file} job "${jobId}" must set a non-empty concurrency.group`,
        );
      }
    }
  });

  it("3 ジョブ系 3 本で prepare はロックなし、think は <lock-key>-think、apply は <lock-key> を取得し、直行・スキップ条件と権限分離を維持する", () => {
    const threeJobSpecs = [
      { file: "reusable-implementer.yml", allowReadyDirect: false },
      { file: "reusable-revise-pr.yml", allowReadyDirect: false },
      { file: "reusable-approve-release.yml", allowReadyDirect: true },
    ] as const;

    for (const spec of threeJobSpecs) {
      const src = readFileSync(join(WORKFLOWS_DIR, spec.file), "utf8");
      const doc = parseWorkflowYaml(src);
      assert.deepEqual(
        validateThreeJobWorkflowIsolation(doc, {
          repoRoot: REPO_ROOT,
          allowOidcInThink: true,
          allowPrepareEngineOidc: true,
        }),
        [],
        spec.file,
      );

      const { jobs } = readReusable(spec.file);
      const { prepare, think, apply } = jobs;
      assert.ok(prepare && think && apply, spec.file);

      // Prepare: ロックなし・outcome と lock-key を出力
      assert.equal(prepare.concurrency, undefined, `${spec.file} prepare`);
      assert.ok(prepare.outputs?.outcome?.includes(".outputs.outcome"));
      assert.ok(prepare.outputs?.["lock-key"]?.includes(".outputs.lock-key"));

      // Think: <lock-key>-think、outcome == 'ready' のみ起動
      assert.deepEqual(think.concurrency, {
        group: `${gha("needs.prepare.outputs.lock-key")}-think`,
        "cancel-in-progress": false,
      });
      assert.match(
        think.if ?? "",
        /needs\.prepare\.outputs\.outcome == 'ready'/,
      );
      assert.doesNotMatch(think.if ?? "", /ready_direct|escalated?_wait/);

      // Apply: <lock-key>、ready + escalated_wait (+ approve-release は ready_direct) で起動し skipped* は起動しない
      assert.deepEqual(apply.concurrency, {
        group: gha("needs.prepare.outputs.lock-key"),
        "cancel-in-progress": false,
      });
      const applyIf = apply.if ?? "";
      assert.match(applyIf, /needs\.prepare\.outputs\.outcome == 'ready'/);
      assert.match(
        applyIf,
        /needs\.prepare\.outputs\.outcome == 'escalated_wait'/,
      );
      if (spec.allowReadyDirect) {
        assert.match(
          applyIf,
          /needs\.prepare\.outputs\.outcome == 'ready_direct'/,
        );
      }
      assert.doesNotMatch(applyIf, /skipped/);

      // Prepare の成果物アップロード条件も apply 直行ケースをカバーする
      const expandedPrepare = expandLocalCompositeSteps(
        doc.jobs?.prepare ?? {},
        REPO_ROOT,
      );
      const expandedUploads = (expandedPrepare.steps ?? []).filter((s) =>
        (s.uses ?? "").startsWith("actions/upload-artifact@"),
      );
      assert.equal(expandedUploads.length, 2, spec.file);
      const guardedUploads = (prepare.steps ?? []).filter(
        (s) =>
          (s.uses ?? "").startsWith("actions/upload-artifact@") ||
          s.uses === "./.toheros/.github/actions/archive-engine",
      );
      assert.equal(guardedUploads.length, 2, spec.file);
      for (const u of guardedUploads) {
        assert.match(u.if ?? "", /escalated_wait/);
        if (spec.allowReadyDirect) {
          assert.match(u.if ?? "", /ready_direct/);
        }
      }
    }
  });

  it("PR 起点 1 ジョブ系 (review-gate / auto-merge-gate3) は先頭にロックなし・Read-Only の resolve-lock を持ち、後続が lock-key で排他される", () => {
    for (const [file, mainJobId, targetStage, expectedNeeds] of [
      [
        "reusable-review-gate.yml",
        "apply",
        "review-gate",
        ["resolve-lock", "think"],
      ],
      [
        "reusable-auto-merge-gate3.yml",
        "auto-merge-gate3",
        "auto-merge-gate3",
        ["resolve-lock"],
      ],
    ] as const) {
      const { jobs } = readReusable(file);
      const jobKeys = Object.keys(jobs);
      assert.equal(jobKeys[0], "resolve-lock", file);

      const resolveLock = jobs["resolve-lock"];
      const mainJob = jobs[mainJobId];
      assert.ok(resolveLock && mainJob, file);

      assert.equal(resolveLock.concurrency, undefined, `${file} resolve-lock`);
      assert.deepEqual(resolveLock.permissions, {
        contents: "read",
        "id-token": "write",
      });
      assert.ok(resolveLock.outputs?.outcome?.includes(".outputs.outcome"));
      assert.ok(
        resolveLock.outputs?.["lock-key"]?.includes(".outputs.lock-key"),
      );

      const doc = parseWorkflowYaml(
        readFileSync(join(WORKFLOWS_DIR, file), "utf8"),
      );
      const expandedResolveLock = expandLocalCompositeSteps(
        doc.jobs?.["resolve-lock"] ?? {},
        REPO_ROOT,
      );
      const appToken = (expandedResolveLock.steps ?? []).find(
        (s) =>
          s.id === "app-token" &&
          (s.uses ?? "").startsWith("actions/create-github-app-token@"),
      );
      assert.ok(appToken, `${file} resolve-lock app-token`);
      assert.equal(appToken.with?.["permission-contents"], "read");
      assert.equal(appToken.with?.["permission-issues"], "read");
      assert.equal(appToken.with?.["permission-pull-requests"], "read");
      assert.equal(appToken.with?.["permission-organization-projects"], "");

      const runStage = (resolveLock.steps ?? []).find(
        (s) => s.uses === "./.toheros/.github/actions/run-stage",
      );
      assert.equal(runStage?.with?.stage, "resolve-lock");
      assert.equal(runStage?.with?.["target-stage"], targetStage);

      assert.deepEqual(mainJob.needs, expectedNeeds);
      assert.deepEqual(mainJob.concurrency, {
        group: gha("needs.resolve-lock.outputs.lock-key"),
        "cancel-in-progress": false,
      });
      assert.match(
        mainJob.if ?? "",
        /needs\.resolve-lock\.outputs\.lock-key != ''/,
      );
      assert.match(mainJob.if ?? "", /skipped_untrusted/);
      assert.match(mainJob.if ?? "", /skipped_unmatched/);
    }
  });

  it("reusable-review-gate.yml は resolve-lock / think / apply の 3 ジョブ構成で think が <lock-key>-think、apply が <lock-key> を取得し権限分離を満たす (#892)", () => {
    const src = readFileSync(
      join(WORKFLOWS_DIR, "reusable-review-gate.yml"),
      "utf8",
    );
    const doc = parseWorkflowYaml(src);
    assert.deepEqual(Object.keys(doc.jobs ?? {}), [
      "resolve-lock",
      "think",
      "apply",
    ]);
    assert.deepEqual(
      validateThreeJobWorkflowIsolation(doc, {
        repoRoot: REPO_ROOT,
        prepareJobId: "resolve-lock",
        allowOidcInThink: true,
        allowPrepareEngineOidc: true,
      }),
      [],
    );
    const { jobs } = readReusable("reusable-review-gate.yml");
    const { think, apply } = jobs;
    assert.ok(think && apply);
    assert.deepEqual(think.needs, ["resolve-lock"]);
    assert.deepEqual(think.concurrency, {
      group: `${gha("needs.resolve-lock.outputs.lock-key")}-think`,
      "cancel-in-progress": false,
    });
    assert.deepEqual(apply.needs, ["resolve-lock", "think"]);
    assert.deepEqual(apply.concurrency, {
      group: gha("needs.resolve-lock.outputs.lock-key"),
      "cancel-in-progress": false,
    });
    assert.deepEqual(apply.permissions, { contents: "read" });
  });

  it("Issue 起点 1 ジョブ系 (spec-writer / project-decomposer / kanban-sync) が toheros-<repo>-issue-<N> と cancel-in-progress: false を使う", () => {
    const expectedGroup = `toheros-${gha("github.repository")}-issue-${gha("inputs.issue-number")}`;
    for (const [file, jobId] of [
      ["reusable-spec-writer.yml", "write-spec"],
      ["reusable-project-decomposer.yml", "decompose-project"],
      ["reusable-parent-project-decomposer.yml", "split-parent-project"],
      ["reusable-kanban-sync.yml", "sync-kanban"],
    ] as const) {
      const { jobs } = readReusable(file);
      assert.deepEqual(
        jobs[jobId]?.concurrency,
        {
          group: expectedGroup,
          "cancel-in-progress": false,
        },
        `${file} ${jobId}`,
      );
    }
  });

  it("deploy-and-loop の両ジョブが toheros-<repo>-deploy と cancel-in-progress: false で直列化される", () => {
    const { jobs } = readReusable("reusable-deploy-and-loop.yml");
    const expected = {
      group: `toheros-${gha("github.repository")}-deploy`,
      "cancel-in-progress": false,
    };
    assert.deepEqual(jobs["deploy-verify-and-loop"]?.concurrency, expected);
    assert.deepEqual(
      jobs["deploy-verify-and-loop-protected"]?.concurrency,
      expected,
    );
  });

  it("approve-release / auto-merge-gate3 / kanban-sync 末尾の advance-parent ジョブが親 Issue キーで排他される", () => {
    for (const [file, prevJobId] of [
      ["reusable-approve-release.yml", "apply"],
      ["reusable-auto-merge-gate3.yml", "auto-merge-gate3"],
      ["reusable-kanban-sync.yml", "sync-kanban"],
    ] as const) {
      const { jobs } = readReusable(file);
      const prev = jobs[prevJobId];
      const adv = jobs["advance-parent"];
      assert.ok(prev && adv, file);
      assert.ok(
        prev.outputs?.["parent-issue-number"]?.includes(
          ".outputs.parent-issue-number",
        ),
        `${file} ${prevJobId} must output parent-issue-number`,
      );

      const parentExpr = `needs.${prevJobId}.outputs.parent-issue-number`;
      assert.deepEqual(adv.needs, [prevJobId]);
      assert.equal(adv.if, gha(`${parentExpr} != ''`));
      assert.deepEqual(adv.concurrency, {
        group: `toheros-${gha("github.repository")}-issue-${gha(parentExpr)}`,
        "cancel-in-progress": false,
      });

      const runStage = (adv.steps ?? []).find(
        (s) => s.uses === "./.toheros/.github/actions/run-stage",
      );
      assert.equal(runStage?.with?.stage, "advance-parent");
      assert.equal(
        runStage?.with?.["parent-issue-number"],
        gha(parentExpr),
        file,
      );
    }
  });

  it("reusable-*.yml の未使用入出力・デッド分岐と toheros.config.json の build 二重実行が整理されている (#905)", () => {
    // 1. reusable-auto-merge-gate3.yml: anthropic-* inputs / ANTHROPIC_API_KEY / claude-prefix を持たない
    const gate3Src = readFileSync(
      join(WORKFLOWS_DIR, "reusable-auto-merge-gate3.yml"),
      "utf8",
    );
    assert.doesNotMatch(gate3Src, /anthropic-|ANTHROPIC_API_KEY|claude-prefix/);

    // 2. reusable-deploy-and-loop.yml: 未使用の parent-issue-number 出力を持たない
    const deployLoop = readReusable("reusable-deploy-and-loop.yml");
    assert.equal(
      deployLoop.jobs["deploy-verify-and-loop"]?.outputs?.[
        "parent-issue-number"
      ],
      undefined,
    );
    assert.equal(
      deployLoop.jobs["deploy-verify-and-loop-protected"]?.outputs?.[
        "parent-issue-number"
      ],
      undefined,
    );

    // 3. reusable-{implementer,revise-pr,approve-release}.yml: 到達不能な escalate_wait 分岐を持たない
    for (const file of [
      "reusable-implementer.yml",
      "reusable-revise-pr.yml",
      "reusable-approve-release.yml",
    ] as const) {
      const src = readFileSync(join(WORKFLOWS_DIR, file), "utf8");
      assert.doesNotMatch(src, /'escalate_wait'/, file);
      assert.match(src, /'escalated_wait'/, file);
    }

    // 4. reusable-spec-writer.yml: event-action の既定値が labeled である
    const specWriter = readReusable("reusable-spec-writer.yml");
    const inputs = (
      (specWriter.raw.on as YamlObject | undefined)?.workflow_call as
        | YamlObject
        | undefined
    )?.inputs as YamlObject | undefined;
    const eventAction = inputs?.["event-action"] as YamlObject | undefined;
    assert.equal(eventAction?.default, "labeled");

    // 5. .github/toheros.config.json: commands.build が空文字で tsc --noEmit を二重実行しない
    const repoConfig = JSON.parse(
      readFileSync(join(REPO_ROOT, ".github", "toheros.config.json"), "utf8"),
    ) as { commands?: { typecheck?: string; build?: string } };
    assert.equal(repoConfig.commands?.typecheck, "pnpm typecheck");
    assert.equal(repoConfig.commands?.build, "");
  });

  it("複数ジョブ 4 reusable でバンドル生成ステップが成果物アップロードと同じ進行条件でガードされ skipped 時は実行されない (#1006)", () => {
    for (const [file, initJobId] of [
      ["reusable-review-gate.yml", "resolve-lock"],
      ["reusable-implementer.yml", "prepare"],
      ["reusable-revise-pr.yml", "prepare"],
      ["reusable-approve-release.yml", "prepare"],
    ] as const) {
      const doc = parseWorkflowYaml(
        readFileSync(join(WORKFLOWS_DIR, file), "utf8"),
      );
      const initJob = doc.jobs?.[initJobId];
      assert.ok(initJob, file);
      const steps = initJob.steps ?? [];
      const findByName = (list: typeof steps, name: string) =>
        list.find((s) => s.name === name);
      const comp = steps.find(
        (s) => s.uses === "./.toheros/.github/actions/archive-engine",
      );
      const guardA =
        comp ?? findByName(steps, "Archive Prepared Engine Modules");
      const guardB = comp
        ? steps.find((s) =>
            (s.uses ?? "").startsWith("actions/upload-artifact@"),
          )
        : findByName(steps, "Upload Prepared Engine Modules Artifact");
      assert.ok(guardA?.if && guardB, file);
      assert.equal(guardA.if, guardB.if, file);
      const expSteps =
        expandLocalCompositeSteps(initJob, REPO_ROOT).steps ?? [];
      const expArchive = findByName(
        expSteps,
        "Archive Prepared Engine Modules",
      );
      const expUpload = findByName(
        expSteps,
        "Upload Prepared Engine Modules Artifact",
      );
      assert.ok(expArchive && expUpload, file);
      assert.match(expArchive.run ?? "", /scripts\/bundle-engine\.mjs/, file);
      assert.equal(expUpload.with?.["retention-days"], 1, file);
      assert.equal(expUpload.with?.["if-no-files-found"], "error", file);
    }
  });

  it("reusable-auto-merge-gate3.yml が先頭 resolve-lock のみ fetch し後続 2 ジョブは tarball 展開のみで id-token 権限を持たない (#995)", () => {
    const src = readFileSync(
      join(WORKFLOWS_DIR, "reusable-auto-merge-gate3.yml"),
      "utf8",
    );
    const lines = src.trimEnd().split("\n").length;
    assert.ok(lines < 515, `expected < 515 lines, got ${lines}`);
    assert.doesNotMatch(
      src,
      /\.\/\.toheros\/\.github\/actions\/(?:app-token|checkout-target|setup-engine)\b/,
    );
    const jobs = parseWorkflowYaml(src).jobs ?? {};
    assert.deepEqual(jobs["resolve-lock"]?.permissions, {
      contents: "read",
      "id-token": "write",
    });
    const archive = (jobs["resolve-lock"]?.steps ?? []).find(
      (s) => s.uses === "./.toheros/.github/actions/archive-engine",
    );
    assert.ok(archive?.if?.includes("skipped_untrusted"));
    assert.ok(archive?.if?.includes("skipped_unmatched"));

    for (const id of ["auto-merge-gate3", "advance-parent"] as const) {
      const job = jobs[id];
      assert.ok(job, id);
      const perms = (job.permissions ?? {}) as Record<string, string>;
      assert.equal("id-token" in perms, false, `${id} must not have id-token`);
      const steps = job.steps ?? [];
      assert.equal(
        steps.some(
          (s) => s.id === "engine-repo" || s.id === "engine-app-token",
        ),
        false,
        `${id} must not resolve OIDC or re-fetch engine`,
      );
      assert.ok(
        steps.some((s) =>
          (s.uses ?? "").startsWith("actions/download-artifact@"),
        ),
        `${id} must download engine artifact`,
      );
      assert.ok(
        steps.some(
          (s) => s.uses === "./.toheros/.github/actions/prepare-trusted-stage",
        ),
        `${id} must use prepare-trusted-stage`,
      );
    }
  });

  it("reusable-kanban-sync.yml が parent-issue-number != '' 時のみ archive し advance-parent は tarball 展開のみで id-token を持たない (#996)", () => {
    const src = readFileSync(
      join(WORKFLOWS_DIR, "reusable-kanban-sync.yml"),
      "utf8",
    );
    const lines = src.trimEnd().split("\n").length;
    assert.ok(lines < 360, `expected < 360 lines, got ${lines}`);
    assert.doesNotMatch(
      src,
      /\.\/\.toheros\/\.github\/actions\/(?:app-token|checkout-target|setup-engine)\b/,
    );
    const jobs = parseWorkflowYaml(src).jobs ?? {};
    const syncSteps = jobs["sync-kanban"]?.steps ?? [];
    const archive = syncSteps.find(
      (s) => s.uses === "./.toheros/.github/actions/archive-engine",
    );
    assert.equal(
      archive?.if,
      gha("steps.run-sync-kanban.outputs.parent-issue-number != ''"),
    );

    const adv = jobs["advance-parent"];
    assert.ok(adv);
    assert.equal(
      adv.if,
      gha("needs.sync-kanban.outputs.parent-issue-number != ''"),
    );
    assert.deepEqual(adv.permissions, { contents: "read" });
    const advSteps = adv.steps ?? [];
    assert.equal(
      advSteps.some(
        (s) => s.id === "engine-repo" || s.id === "engine-app-token",
      ),
      false,
    );
    assert.ok(
      advSteps.some((s) =>
        (s.uses ?? "").startsWith("actions/download-artifact@"),
      ),
    );
    assert.ok(
      advSteps.some(
        (s) => s.uses === "./.toheros/.github/actions/prepare-trusted-stage",
      ),
    );
  });
});
