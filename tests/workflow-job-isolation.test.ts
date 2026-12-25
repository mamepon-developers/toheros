import "reflect-metadata";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { describe, it } from "node:test";
import type { PatchArtifactDto } from "../core/entities/dto/index.ts";
import {
  type IShellExecutor,
  resolveImplementArtifactPaths,
} from "../core/entities/utility/index.ts";
import {
  AuthorAssociationVo,
  BodyVo,
  BranchName,
  ClientActorVo,
  CollaboratorPermissionVo,
  CommitSha,
  CountVo,
  FlagVo,
  HeadCiStateVo,
  IssueNumber,
  ItemStateVo,
  KanbanStatus,
  LabelName,
  PullRequestMergeableStateVo,
  PullRequestNumber,
  PullRequestReviewStateVo,
  RepositorySlug,
  TextVo,
  TitleVo,
} from "../core/entities/vo/index.ts";
import type { IClientIssueApi } from "../src/client/interfaces/IClientIssueApi.ts";
import type { IClientPullRequestApi } from "../src/client/interfaces/IClientPullRequestApi.ts";
import type { IClientRunContext } from "../src/client/interfaces/IClientRunContext.ts";
import { DI_TYPES } from "../src/DITypes.ts";
import {
  buildApplyContainer,
  buildDecideContainer,
  buildThinkContainer,
  runWorkflowStage,
} from "../src/di.config.ts";
import type { IIssuePresenter } from "../src/presenter/interfaces/IIssuePresenter.ts";
import type { IKanbanPresenter } from "../src/presenter/interfaces/IKanbanPresenter.ts";
import type { IPullRequestPresenter } from "../src/presenter/interfaces/IPullRequestPresenter.ts";
import type { IClaudeRepository } from "../src/repository/interfaces/IClaudeRepository.ts";
import type { IGitPublisher } from "../src/workspace/interfaces/IGitPublisher.ts";
import type { IGitWorkspace } from "../src/workspace/interfaces/IGitWorkspace.ts";
import {
  createMockClientPullRequestApi,
  createMockClientRunContext,
  createMockGitWorkspace,
  createMockIssuePresenter,
  createMockKanbanPresenter,
  createMockPullRequestPresenter,
} from "./helpers/mocks.ts";
import {
  expandLocalCompositeSteps,
  parseWorkflowYaml,
  validateThreeJobWorkflowIsolation,
  type YamlObject,
} from "./helpers/workflow-yaml-parser.ts";

const REPO_ROOT = join(import.meta.dirname, "..");
const BASE_SHA = "a".repeat(40);
const NEW_SHA = "b".repeat(40);

describe("reusable-issue-implement.yml 3-job security isolation (#475)", () => {
  const reusableYaml = readFileSync(
    join(REPO_ROOT, ".github", "workflows", "reusable-issue-implement.yml"),
    "utf8",
  );
  const selfCallerYaml = readFileSync(
    join(REPO_ROOT, ".github", "workflows", "issue-implement.yml"),
    "utf8",
  );
  const starterCallerYaml = readFileSync(
    join(
      REPO_ROOT,
      "templates",
      "caller-repo",
      "child",
      ".github",
      "workflows",
      "issue-implement.yml",
    ),
    "utf8",
  );
  const doc = parseWorkflowYaml(reusableYaml);

  it("defines prepare / decide / think / apply jobs with zero isolation violations", () => {
    assert.deepEqual(Object.keys(doc.jobs ?? {}), [
      "prepare",
      "decide",
      "think",
      "apply",
    ]);
    assert.deepEqual(doc.jobs?.decide?.needs, ["prepare"]);
    assert.match(
      doc.jobs?.decide?.if ?? "",
      /needs\.prepare\.outputs\.outcome == 'ready'/,
    );
    assert.deepEqual(doc.jobs?.think?.needs, ["prepare", "decide"]);
    assert.match(
      doc.jobs?.think?.if ?? "",
      /needs\.decide\.outputs\.outcome == 'proceed'/,
    );
    assert.deepEqual(doc.jobs?.apply?.needs, ["prepare", "decide", "think"]);
    assert.match(
      doc.jobs?.apply?.if ?? "",
      /needs\.decide\.result != 'cancelled'/,
    );
    assert.deepEqual(
      validateThreeJobWorkflowIsolation(doc, {
        repoRoot: REPO_ROOT,
        allowOidcInThink: true,
        allowPrepareEngineOidc: true,
      }),
      [],
    );
  });

  it("enforces OIDC-only mode (a) on Think (contents: read + id-token: write, zero secrets, cache restore only)", () => {
    const think = doc.jobs?.think;
    assert.ok(think);
    const expandedThink = expandLocalCompositeSteps(think, REPO_ROOT);
    assert.deepEqual(think.permissions, {
      contents: "read",
      "id-token": "write",
    });
    assert.deepEqual(doc.jobs?.prepare?.permissions, {
      contents: "read",
      "id-token": "write",
    });
    assert.deepEqual(doc.jobs?.apply?.permissions, { contents: "read" });

    // OIDC-only: ANTHROPIC_API_KEY is not even accepted as a workflow_call secret on reusable-issue-implement.yml
    const wfCallSecrets = (
      doc.on?.workflow_call as { secrets?: Record<string, unknown> } | undefined
    )?.secrets;
    assert.ok(wfCallSecrets);
    assert.equal("ANTHROPIC_API_KEY" in wfCallSecrets, false);
    for (const callerSrc of [selfCallerYaml, starterCallerYaml]) {
      const callerDoc = parseWorkflowYaml(callerSrc);
      const callJobSecrets = callerDoc.jobs?.["call-implementer"]?.secrets as
        | Record<string, unknown>
        | undefined;
      assert.ok(callJobSecrets);
      assert.equal("ANTHROPIC_API_KEY" in callJobSecrets, false);
    }

    // Think restores cache strictly via actions/cache/restore (SHA-pinned) and uploads only patch + result JSON
    const cacheSteps = (expandedThink.steps ?? []).filter((s) =>
      (s.uses ?? "").startsWith("actions/cache"),
    );
    assert.equal(cacheSteps.length, 2);
    for (const s of cacheSteps) {
      assert.match(s.uses ?? "", /^actions\/cache\/restore@[0-9a-f]{40}$/);
    }
    const uploadSteps = (expandedThink.steps ?? []).filter((s) =>
      (s.uses ?? "").startsWith("actions/upload-artifact@"),
    );
    assert.equal(uploadSteps.length, 1);
    const uploadedPaths = String(uploadSteps[0]?.with?.path ?? "");
    assert.match(uploadedPaths, /implement-patch\.json/);
    assert.match(uploadedPaths, /implement-think-result\.json/);
  });

  it("restricts Apply to explicit named artifact downloads and invokes phase-specific stages across all 4 jobs", () => {
    const expandedPrepare = expandLocalCompositeSteps(
      doc.jobs?.prepare ?? {},
      REPO_ROOT,
    );
    const expandedDecide = expandLocalCompositeSteps(
      doc.jobs?.decide ?? {},
      REPO_ROOT,
    );
    const expandedThink = expandLocalCompositeSteps(
      doc.jobs?.think ?? {},
      REPO_ROOT,
    );
    const expandedApply = expandLocalCompositeSteps(
      doc.jobs?.apply ?? {},
      REPO_ROOT,
    );
    assert.deepEqual(doc.jobs?.decide?.permissions, {
      contents: "read",
      "id-token": "write",
    });
    assert.equal(
      (expandedDecide.steps ?? []).some((s) =>
        (s.uses ?? "").startsWith("actions/checkout@"),
      ),
      false,
      "decide must not checkout caller repository",
    );
    const decideCacheSteps = (expandedDecide.steps ?? []).filter((s) =>
      (s.uses ?? "").startsWith("actions/cache"),
    );
    assert.equal(decideCacheSteps.length, 1);
    assert.match(
      decideCacheSteps[0]?.uses ?? "",
      /^actions\/cache\/restore@[0-9a-f]{40}$/,
    );

    const prepRun =
      (expandedPrepare.steps ?? []).find((s) =>
        (s.run ?? "").includes("src/stages/implement-"),
      )?.run ?? "";
    const decideRun =
      (expandedDecide.steps ?? []).find((s) =>
        (s.run ?? "").includes("src/stages/implement-"),
      )?.run ?? "";
    const thinkRun =
      (expandedThink.steps ?? []).find((s) =>
        (s.run ?? "").includes("src/stages/implement-"),
      )?.run ?? "";
    const applyRun =
      (expandedApply.steps ?? []).find((s) =>
        (s.run ?? "").includes("src/stages/implement-"),
      )?.run ?? "";

    assert.match(prepRun, /src\/stages\/implement-prepare\.ts/);
    assert.match(decideRun, /src\/stages\/implement-decide\.ts/);
    assert.match(thinkRun, /src\/stages\/implement-think\.ts/);
    assert.match(applyRun, /src\/stages\/implement-apply\.ts/);

    const downloads = (expandedApply.steps ?? []).filter((s) =>
      (s.uses ?? "").startsWith("actions/download-artifact@"),
    );
    assert.equal(downloads.length, 4);
    const ghaExpr = (inner: string) => `${"$"}{{ ${inner} }}`;
    assert.deepEqual(
      downloads.map((d) => d.with?.name),
      [
        `implement-engine-${ghaExpr("github.run_id")}-${ghaExpr("github.run_attempt")}`,
        `implement-prepare-${ghaExpr("github.run_id")}-${ghaExpr("github.run_attempt")}`,
        `implement-decide-${ghaExpr("github.run_id")}-${ghaExpr("github.run_attempt")}`,
        `implement-think-${ghaExpr("github.run_id")}-${ghaExpr("github.run_attempt")}`,
      ],
    );
  });

  it("detects violations when Think leaks secrets/cache-save, Apply runs Claude, or Apply downloads unnamed artifacts", () => {
    const withThinkSecret = parseWorkflowYaml(`
jobs:
  prepare:
    permissions:
      contents: read
    steps:
      - run: echo ok
  think:
    permissions:
      contents: write
    steps:
      - uses: actions/cache@v4
        with:
          path: ~/.cache
          key: k
      - env:
          LEAK: \${{ secrets.GH_APP_PRIVATE_KEY }}
        run: echo bad
  apply:
    permissions:
      contents: read
    steps:
      - uses: actions/create-github-app-token@v2
      - uses: actions/download-artifact@v4
        with:
          path: /tmp/all
      - env:
          ANTHROPIC_FEDERATION_RULE_ID: fdrl_123
        run: node src/stages/implement-think.ts
`);
    const violations = validateThreeJobWorkflowIsolation(withThinkSecret);
    assert.ok(violations.some((v) => v.includes("contents: read")));
    assert.ok(violations.some((v) => v.includes("secrets.*")));
    assert.ok(violations.some((v) => v.includes("must not save cache")));
    assert.ok(
      violations.some((v) => v.includes("Anthropic/Claude environment")),
    );
    assert.ok(
      violations.some((v) =>
        v.includes("must not execute Claude or Think/monolithic stages"),
      ),
    );
    assert.ok(violations.some((v) => v.includes("explicit with.name")));
  });
});

describe("3-stage runtime pipeline (implement-prepare -> implement-think -> implement-apply)", () => {
  function configurePhaseContainer(
    kind: "prepare" | "think" | "apply",
    env: NodeJS.ProcessEnv,
    logs: {
      apiCalls: string[];
      claudeCalls: string[];
      shellCalls: string[];
      published: string[];
      statuses: KanbanStatus[];
      waitComments: string[];
    },
  ) {
    const c =
      kind === "think" ? buildThinkContainer(env) : buildApplyContainer(env);
    const repo = new RepositorySlug("mamepon-developers/toheros");
    c.rebind<IClientRunContext>(DI_TYPES.ClientRunContext).toConstantValue(
      createMockClientRunContext({
        repository: () => repo,
        runUrl: () =>
          new TextVo(
            "https://github.com/mamepon-developers/toheros/actions/runs/1",
          ),
        outputFilePath: () =>
          env.GITHUB_OUTPUT ? new TextVo(env.GITHUB_OUTPUT) : null,
        readEventPayload: () => null,
        resolveDefaultBranch: async () => {
          logs.apiCalls.push("resolveDefaultBranch");
          return new BranchName("develop");
        },
      }),
    );
    c.rebind<IClientIssueApi>(DI_TYPES.ClientIssueApi).toConstantValue({
      getIssue: async (_r: RepositorySlug, num: IssueNumber) => {
        logs.apiCalls.push(`getIssue:${num.getValue()}`);
        return {
          issueNumber: num,
          nodeId: new TextVo(`I_${num.getValue()}`),
          state: ItemStateVo.Open,
          title: new TextVo("Three job implementer"),
          body: new BodyVo("- [ ] Isolate jobs"),
          labels: [
            new LabelName("AI"),
            new LabelName("impact:low"),
            new LabelName("severity:low"),
            new LabelName("status:ready"),
          ],
          hasParent: new FlagVo(false),
          subIssueCount: new CountVo(0),
        };
      },
      listComments: async () => {
        logs.apiCalls.push("listComments");
        return [];
      },
      listEvents: async () => [],
      getHierarchy: async () => ({
        parent: null,
        subIssues: [],
        parentSubIssues: [],
      }),
    } as unknown as IClientIssueApi);
    c.rebind<IClientPullRequestApi>(
      DI_TYPES.ClientPullRequestApi,
    ).toConstantValue(
      createMockClientPullRequestApi({
        findOpenByHead: async () => {
          logs.apiCalls.push("findOpenByHead");
          return null;
        },
        branchExists: async () => false,
        listTags: async () => [],
      }),
    );
    c.rebind<IClaudeRepository>(DI_TYPES.ClaudeRepository).toConstantValue({
      extractJson: <T>(raw: string) => JSON.parse(raw) as T,
      runAgent: async (o) => {
        logs.claudeCalls.push(`${kind}:agent:${o.promptFileName?.getValue()}`);
      },
      runJson: async <T>(o: Parameters<IClaudeRepository["runJson"]>[0]) => {
        logs.claudeCalls.push(`${kind}:json:${o.promptFileName?.getValue()}`);
        return {
          verified_indices: [0],
          unmet_required_indices: [],
        } as unknown as T;
      },
    });
    c.rebind<IShellExecutor>(DI_TYPES.ShellExecutor).toConstantValue({
      run: (cmd) => logs.shellCalls.push(`${kind}:run:${cmd}`),
      runUntrusted: (cmd) => logs.shellCalls.push(`${kind}:untrusted:${cmd}`),
      capture: () => "{}",
      setupPackageManager: () => logs.shellCalls.push(`${kind}:setupPM`),
      runQualityGates: () => logs.shellCalls.push(`${kind}:qualityGates`),
    });
    const samplePatchText =
      "diff --git a/src/demo.ts b/src/demo.ts\nnew file mode 100644\n--- /dev/null\n+++ b/src/demo.ts\n@@ -0,0 +1 @@\n+export const ok = 1;\n";
    const samplePatch: PatchArtifactDto = {
      baseSha: CommitSha.of(BASE_SHA),
      patch: new TextVo(samplePatchText),
      changedFiles: [new TextVo("src/demo.ts")],
      modeChanges: [
        {
          path: new TextVo("src/demo.ts"),
          oldMode: new TextVo("000000"),
          newMode: new TextVo("100644"),
        },
      ],
    };
    c.rebind<IGitWorkspace>(DI_TYPES.GitWorkspace).toConstantValue({
      checkoutBranch: () => {},
      checkoutCommit: (sha, branch) => {
        const branchStr =
          branch instanceof BranchName ? branch.getValue() : branch;
        logs.published.push(
          `checkoutCommit:${kind}:${branchStr}:${sha.getValue()}`,
        );
      },
      remoteBranchSha: () => null,
      diffAgainst: () => samplePatchText,
      diffWorkingTreeAgainst: () => samplePatchText,
      changedFiles: () => ["src/demo.ts"],
      listChangedAndWorkingTreeFiles: () => ["src/demo.ts"],
      fetchBase: () => {},
      diffLastCommit: () => samplePatchText,
      changedFilesInLastCommit: () => ["src/demo.ts"],
      conflictedFiles: () => [],
      numstatAgainst: () => "1\t0\tsrc/demo.ts\n",
      hasUncommittedChanges: () => true,
      headSha: () => CommitSha.of(BASE_SHA),
      exportPatch: () => samplePatch,
    });
    if (c.isBound(DI_TYPES.GitPublisher)) {
      c.rebind<IGitPublisher>(DI_TYPES.GitPublisher).toConstantValue({
        applyVerified: (_p, base) => {
          logs.published.push(`applyVerified:${base.getValue()}`);
          return CommitSha.of(NEW_SHA);
        },
        push: (b, rem) => {
          logs.published.push(
            `push:${b.getValue()}:${rem ? rem.getValue() : "-"}`,
          );
        },
        rebaseOnto: () => {
          throw new Error("unexpected rebaseOnto");
        },
      });
    }
    c.rebind<IKanbanPresenter>(DI_TYPES.KanbanPresenter).toConstantValue(
      createMockKanbanPresenter({
        ensureLabel: async () => {},
        syncIssueLabels: async ({ status }) => {
          if (status) logs.statuses.push(status);
        },
      }),
    );
    c.rebind<IIssuePresenter>(DI_TYPES.IssuePresenter).toConstantValue(
      createMockIssuePresenter({
        extractUncheckedChecklist: () => [
          {
            index: new CountVo(0),
            text: new TextVo("Isolate jobs"),
            details: new TextVo(""),
          },
        ],
        applyVerifiedChecklist: () => "- [x] Isolate jobs",
        upsertPullRequestSection: (b: string, u: string) => `PR: ${u}\n\n${b}`,
        updateIssueBody: async () => {},
        postWaitComment: async (
          _r: RepositorySlug,
          _n: IssueNumber,
          reason: string,
        ) => {
          logs.waitComments.push(reason);
        },
        postComment: async () => {},
        addLabels: async () => {},
        removeAiLabel: async () => {},
        linkChildPullRequestToParent: async () => {},
      }),
    );
    c.rebind<IPullRequestPresenter>(
      DI_TYPES.PullRequestPresenter,
    ).toConstantValue(
      createMockPullRequestPresenter({
        clearAutoReleaseGateLabels: async () => {},
        setAutoReleaseGateLabel: async () => {},
        postComment: async () => {},
        listTags: async () => [],
        remoteBranchExists: async () => true,
        createRemoteBranchFromBase: async () => ({ created: false }),
        renderIssuePr: () => ({
          title: new TitleVo("feat: #475"),
          body: new BodyVo("Refs #475"),
        }),
        createOrUpdatePullRequest: async () => ({
          created: new FlagVo(true),
          pullRequest: {
            pullRequestNumber: new PullRequestNumber(609),
            htmlUrl: new TextVo(
              "https://github.com/mamepon-developers/toheros/pull/609",
            ),
          },
          conflictReason: null,
        }),
        syncVersionLabel: async () => {},
        addLabels: async () => {},
        requestReviewers: async () => {},
        replyToReviewComment: async () => {},
        pushBranch: () => {},
      }),
    );
    return c;
  }

  it("executes prepare -> think (no GitPublisher, zero GitHub API calls) -> apply (zero Claude/shell, ignores stray files)", async () => {
    const dir = mkdtempSync(join(tmpdir(), "wf-3job-"));
    try {
      const outputFile = join(dir, "github-output.txt");
      writeFileSync(outputFile, "", "utf8");
      const logs = {
        apiCalls: [] as string[],
        claudeCalls: [] as string[],
        shellCalls: [] as string[],
        published: [] as string[],
        statuses: [] as KanbanStatus[],
        waitComments: [] as string[],
      };
      const baseEnv: NodeJS.ProcessEnv = {
        STAGE_ISSUE_NUMBER: String(new IssueNumber(475).getValue()),
        STAGE_ARTIFACT_DIR: dir,
        GITHUB_OUTPUT: outputFile,
      };

      // 1. Prepare
      const prepRes = await runWorkflowStage("implement-prepare", {
        env: baseEnv,
        container: configurePhaseContainer("prepare", baseEnv, logs),
      });
      assert.equal(prepRes.success, true);
      assert.match(readFileSync(outputFile, "utf8"), /outcome=ready/);
      assert.equal(
        logs.claudeCalls.filter((c) => c.startsWith("prepare:")).length,
        0,
      );
      assert.equal(
        logs.shellCalls.filter((c) => c.startsWith("prepare:")).length,
        0,
      );

      // 2. Think (isolated buildThinkContainer: zero GitHub API calls, GitPublisher unbound)
      logs.apiCalls.length = 0;
      const thinkContainer = configurePhaseContainer("think", baseEnv, logs);
      assert.equal(thinkContainer.isBound(DI_TYPES.GitPublisher), false);
      const thinkRes = await runWorkflowStage("implement-think", {
        env: baseEnv,
        container: thinkContainer,
      });
      assert.equal(thinkRes.success, true);
      assert.deepEqual(logs.apiCalls, []);
      const paths = resolveImplementArtifactPaths(dir);
      assert.equal(existsSync(paths.patchPath), true);
      assert.equal(existsSync(paths.thinkResultPath), true);

      // Plant an unexpected stray file in artifactDir to verify Apply ignores non-whitelisted files
      writeFileSync(
        join(dir, "unexpected-extra.json"),
        "{ invalid json",
        "utf8",
      );

      // 3. Apply (zero Claude/quality-gate execution, verifies & publishes patch)
      const applyEnv: NodeJS.ProcessEnv = {
        ...baseEnv,
        STAGE_THINK_JOB_RESULT: "success",
      };
      const applyRes = await runWorkflowStage("implement-apply", {
        env: applyEnv,
        container: configurePhaseContainer("apply", applyEnv, logs),
      });
      assert.equal(applyRes.success, true);
      assert.equal(
        logs.claudeCalls.filter((c) => c.startsWith("apply:")).length,
        0,
      );
      assert.equal(
        logs.shellCalls.filter((c) => c.startsWith("apply:")).length,
        0,
      );
      assert.ok(logs.published.includes(`applyVerified:${BASE_SHA}`));
      assert.ok(logs.published.includes("push:feature/issue-475:-"));
      assert.deepEqual(logs.statuses, [
        KanbanStatus.InProgress,
        KanbanStatus.InReview,
      ]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("escalates Issue to Wait without commit or push when Think job fails before producing artifacts", async () => {
    const dir = mkdtempSync(join(tmpdir(), "wf-3job-fail-"));
    try {
      const logs = {
        apiCalls: [] as string[],
        claudeCalls: [] as string[],
        shellCalls: [] as string[],
        published: [] as string[],
        statuses: [] as KanbanStatus[],
        waitComments: [] as string[],
      };
      const baseEnv: NodeJS.ProcessEnv = {
        STAGE_ISSUE_NUMBER: "475",
        STAGE_ARTIFACT_DIR: dir,
      };
      await runWorkflowStage("implement-prepare", {
        env: baseEnv,
        container: configurePhaseContainer("prepare", baseEnv, logs),
      });

      const applyEnv: NodeJS.ProcessEnv = {
        ...baseEnv,
        STAGE_THINK_JOB_RESULT: "failure",
      };
      const exitCodes: number[] = [];
      const applyRes = await runWorkflowStage("implement-apply", {
        env: applyEnv,
        container: configurePhaseContainer("apply", applyEnv, logs),
        logError: () => {},
        exitFn: (code) => exitCodes.push(code),
      });
      assert.equal(applyRes.success, false);
      assert.deepEqual(exitCodes, [1]);
      assert.deepEqual(logs.published, []);
      // prepare は外部書き込みを行わないため InProgress は付与されない。
      assert.deepEqual(logs.statuses, [KanbanStatus.Wait]);
      assert.equal(logs.waitComments.length, 1);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("reusable-pr-revise.yml & reusable-release-promote.yml 3-job security isolation (#476)", () => {
  const ghaExpr = (inner: string) => `${"$"}{{ ${inner} }}`;
  const targets = [
    {
      reusable: "reusable-pr-revise.yml",
      caller: "pr-revise.yml",
      callerJob: "call-revise-pr",
      stagePrefix: "revise-pr",
      artifactPrefix: "revise-pr",
      hasDecide: true,
      expectedJobs: ["prepare", "decide", "think", "apply"],
    },
    {
      reusable: "reusable-release-promote.yml",
      caller: "release-promote.yml",
      callerJob: "call-approve-release",
      stagePrefix: "promote-release",
      artifactPrefix: "promote-release",
      hasDecide: false,
      expectedJobs: ["prepare", "think", "apply", "advance-parent"],
    },
  ] as const;

  for (const t of targets) {
    it(`${t.reusable} defines prepare / think / apply with zero isolation violations and OIDC-only Think`, () => {
      const reusableSrc = readFileSync(
        join(REPO_ROOT, ".github", "workflows", t.reusable),
        "utf8",
      );
      const selfCallerSrc = readFileSync(
        join(REPO_ROOT, ".github", "workflows", t.caller),
        "utf8",
      );
      const starterCallerSrc = readFileSync(
        join(
          REPO_ROOT,
          "templates",
          "caller-repo",
          "child",
          ".github",
          "workflows",
          t.caller,
        ),
        "utf8",
      );
      const doc = parseWorkflowYaml(reusableSrc);

      assert.deepEqual(Object.keys(doc.jobs ?? {}), [...t.expectedJobs]);
      if (t.hasDecide) {
        assert.deepEqual(doc.jobs?.decide?.needs, ["prepare"]);
        assert.match(
          doc.jobs?.decide?.if ?? "",
          /needs\.prepare\.outputs\.outcome == 'ready'/,
        );
        assert.deepEqual(doc.jobs?.think?.needs, ["prepare", "decide"]);
        assert.match(
          doc.jobs?.think?.if ?? "",
          /needs\.decide\.outputs\.outcome == 'proceed'/,
        );
        assert.deepEqual(doc.jobs?.apply?.needs, [
          "prepare",
          "decide",
          "think",
        ]);
        assert.deepEqual(doc.jobs?.decide?.permissions, {
          contents: "read",
          "id-token": "write",
        });
      } else {
        assert.deepEqual(doc.jobs?.think?.needs, ["prepare"]);
        assert.deepEqual(doc.jobs?.apply?.needs, ["prepare", "think"]);
      }
      assert.deepEqual(
        validateThreeJobWorkflowIsolation(doc, {
          repoRoot: REPO_ROOT,
          allowOidcInThink: true,
          allowPrepareEngineOidc: true,
        }),
        [],
      );
      assert.deepEqual(doc.jobs?.prepare?.permissions, {
        contents: "read",
        "id-token": "write",
      });
      assert.deepEqual(doc.jobs?.think?.permissions, {
        contents: "read",
        "id-token": "write",
      });
      assert.deepEqual(doc.jobs?.apply?.permissions, { contents: "read" });

      const wfCallSecrets = (
        doc.on?.workflow_call as
          | { secrets?: Record<string, unknown> }
          | undefined
      )?.secrets;
      assert.ok(wfCallSecrets);
      assert.equal("ANTHROPIC_API_KEY" in wfCallSecrets, false);

      assert.equal(selfCallerSrc, starterCallerSrc);
      const callerDoc = parseWorkflowYaml(selfCallerSrc);
      const callerSecrets = callerDoc.jobs?.[t.callerJob]?.secrets as
        | Record<string, unknown>
        | undefined;
      assert.ok(callerSecrets);
      assert.equal("ANTHROPIC_API_KEY" in callerSecrets, false);

      const expandedPrepare = expandLocalCompositeSteps(
        doc.jobs?.prepare ?? {},
        REPO_ROOT,
      );
      const expandedThink = expandLocalCompositeSteps(
        doc.jobs?.think ?? {},
        REPO_ROOT,
      );
      const expandedApply = expandLocalCompositeSteps(
        doc.jobs?.apply ?? {},
        REPO_ROOT,
      );

      const cacheSteps = (expandedThink.steps ?? []).filter((s) =>
        (s.uses ?? "").startsWith("actions/cache"),
      );
      assert.equal(cacheSteps.length, 2);
      for (const s of cacheSteps) {
        assert.match(s.uses ?? "", /^actions\/cache\/restore@[0-9a-f]{40}$/);
      }

      const prepRun =
        (expandedPrepare.steps ?? []).find((s) =>
          (s.run ?? "").includes(`src/stages/${t.stagePrefix}-`),
        )?.run ?? "";
      const thinkRun =
        (expandedThink.steps ?? []).find((s) =>
          (s.run ?? "").includes(`src/stages/${t.stagePrefix}-`),
        )?.run ?? "";
      const applyRun =
        (expandedApply.steps ?? []).find((s) =>
          (s.run ?? "").includes(`src/stages/${t.stagePrefix}-`),
        )?.run ?? "";

      assert.match(
        prepRun,
        new RegExp(`src/stages/${t.stagePrefix}-prepare\\.ts`),
      );
      assert.match(
        thinkRun,
        new RegExp(`src/stages/${t.stagePrefix}-think\\.ts`),
      );
      assert.match(
        applyRun,
        new RegExp(`src/stages/${t.stagePrefix}-apply\\.ts`),
      );

      if (t.hasDecide) {
        const expandedDecide = expandLocalCompositeSteps(
          doc.jobs?.decide ?? {},
          REPO_ROOT,
        );
        const decideRun =
          (expandedDecide.steps ?? []).find((s) =>
            (s.run ?? "").includes(`src/stages/${t.stagePrefix}-`),
          )?.run ?? "";
        assert.match(
          decideRun,
          new RegExp(`src/stages/${t.stagePrefix}-decide\\.ts`),
        );
        assert.equal(
          (expandedDecide.steps ?? []).some((s) =>
            (s.uses ?? "").startsWith("actions/checkout@"),
          ),
          false,
          `${t.reusable} decide must not checkout caller repository`,
        );
      }

      const downloads = (expandedApply.steps ?? []).filter((s) =>
        (s.uses ?? "").startsWith("actions/download-artifact@"),
      );
      const expectedDownloads = t.hasDecide
        ? [
            `${t.artifactPrefix}-engine-${ghaExpr("github.run_id")}-${ghaExpr("github.run_attempt")}`,
            `${t.artifactPrefix}-prepare-${ghaExpr("github.run_id")}-${ghaExpr("github.run_attempt")}`,
            `${t.artifactPrefix}-decide-${ghaExpr("github.run_id")}-${ghaExpr("github.run_attempt")}`,
            `${t.artifactPrefix}-think-${ghaExpr("github.run_id")}-${ghaExpr("github.run_attempt")}`,
          ]
        : [
            `${t.artifactPrefix}-engine-${ghaExpr("github.run_id")}-${ghaExpr("github.run_attempt")}`,
            `${t.artifactPrefix}-prepare-${ghaExpr("github.run_id")}-${ghaExpr("github.run_attempt")}`,
            `${t.artifactPrefix}-think-${ghaExpr("github.run_id")}-${ghaExpr("github.run_attempt")}`,
          ];
      assert.equal(downloads.length, expectedDownloads.length);
      assert.deepEqual(
        downloads.map((d) => d.with?.name),
        expectedDownloads,
      );
    });
  }
});

describe("4 composite actions & 3-job OIDC bootstrap / ./caller separation (#693)", () => {
  const ghaExpr = (inner: string) => `${"$"}{{ ${inner} }}`;

  it("defines prepare-trusted-stage, prepare-isolated-stage, archive-engine, and run-stage composite actions with required inputs and outputs", () => {
    const keys = (s: string) => (s ? s.split(" ") : []);
    const specs = [
      {
        name: "prepare-trusted-stage",
        inputs: keys(
          "app-id private-key fallback-pat repositories contents issues pull-requests organization-projects target-dir fetch-depth sparse-checkout configure-credential-helper config-path cache-mode cache-pm cache-claude",
        ),
        outputs: keys("token github-token app-slug claude-prefix"),
      },
      {
        name: "prepare-isolated-stage",
        inputs: keys(
          "target-dir checkout-caller fetch-depth sparse-checkout config-path cache-pm cache-claude context-artifact-name context-artifact-dir",
        ),
        outputs: keys("claude-prefix"),
      },
      {
        name: "archive-engine",
        inputs: keys("artifact-name engine-repo engine-ref engine-sha"),
        outputs: keys(""),
      },
      {
        name: "run-stage",
        inputs: [
          "stage",
          "target-dir",
          "github-token",
          "app-slug",
          "issue-number",
          "pr-number",
          "event-action",
          "trigger-label",
          "config-path",
          "artifact-dir",
          "think-job-result",
          "discover-only",
          "claude-prefix",
          "anthropic-federation-rule-id",
          "anthropic-organization-id",
          "anthropic-service-account-id",
          "anthropic-workspace-id",
          "anthropic-oidc-audience",
        ],
        outputs: ["outcome"],
      },
    ] as const;

    assert.deepEqual(
      readdirSync(join(REPO_ROOT, ".github", "actions")).sort(),
      [
        "archive-engine",
        "prepare-isolated-stage",
        "prepare-trusted-stage",
        "run-stage",
      ],
    );
    for (const s of specs) {
      const p = join(REPO_ROOT, ".github", "actions", s.name, "action.yml");
      assert.equal(existsSync(p), true, `${p} must exist`);
      const parsed = parseWorkflowYaml(readFileSync(p, "utf8")) as YamlObject;
      assert.equal(
        (parsed.runs as YamlObject | undefined)?.using,
        "composite",
        `${s.name} must use composite runner`,
      );
      const declaredInputs = Object.keys(
        (parsed.inputs as YamlObject | undefined) ?? {},
      );
      for (const reqIn of s.inputs) {
        assert.ok(
          declaredInputs.includes(reqIn),
          `${s.name} must declare input "${reqIn}"`,
        );
      }
      const declaredOutputs = Object.keys(
        (parsed.outputs as YamlObject | undefined) ?? {},
      );
      for (const reqOut of s.outputs) {
        assert.ok(
          declaredOutputs.includes(reqOut),
          `${s.name} must declare output "${reqOut}"`,
        );
      }
    }
  });

  it("preserves exact prepare-isolated-stage / run-stage input-output schemas and token/secret isolation boundaries with bundled path enabled (#1005)", () => {
    const isoDoc = parseWorkflowYaml(
      readFileSync(
        join(
          REPO_ROOT,
          ".github",
          "actions",
          "prepare-isolated-stage",
          "action.yml",
        ),
        "utf8",
      ),
    ) as YamlObject;
    assert.deepEqual(
      Object.keys((isoDoc.inputs as YamlObject | undefined) ?? {}).sort(),
      [
        "cache-claude",
        "cache-pm",
        "checkout-caller",
        "config-path",
        "context-artifact-dir",
        "context-artifact-name",
        "fetch-depth",
        "sparse-checkout",
        "target-dir",
      ],
    );
    assert.deepEqual(
      Object.keys((isoDoc.outputs as YamlObject | undefined) ?? {}),
      ["claude-prefix"],
    );

    const runDoc = parseWorkflowYaml(
      readFileSync(
        join(REPO_ROOT, ".github", "actions", "run-stage", "action.yml"),
        "utf8",
      ),
    ) as YamlObject;
    assert.deepEqual(
      Object.keys((runDoc.outputs as YamlObject | undefined) ?? {}).sort(),
      [
        "cross-parent-issue-number",
        "cross-parent-repository",
        "lock-key",
        "outcome",
        "parent-issue-number",
        "parent-repository",
      ],
    );
    const runSteps = ((runDoc.runs as YamlObject | undefined)?.steps ??
      []) as Array<{
      id?: string;
      env?: Record<string, unknown>;
    }>;
    const detEnv = JSON.stringify(
      runSteps.find((s) => s.id === "run-deterministic")?.env ?? {},
    );
    const thinkEnv = JSON.stringify(
      runSteps.find((s) => s.id === "run-think")?.env ?? {},
    );
    assert.doesNotMatch(detEnv, /ANTHROPIC_|TOHEROS_CLAUDE_CLI_PREFIX/);
    assert.doesNotMatch(thinkEnv, /GH_TOKEN|PROJECT_PAT|GH_APP_SLUG/);
    assert.doesNotMatch(JSON.stringify(runDoc), /\bANTHROPIC_API_KEY\b/);

    const badDoc = parseWorkflowYaml(
      [
        "name: bad",
        "jobs:",
        "  prepare:",
        "    runs-on: ubuntu-latest",
        "    permissions:",
        "      contents: write",
        "    steps:",
        "      - name: Leak bundled think in write job",
        "        run: node dist/bundled/stages/implement-think.mjs",
        "  think:",
        "    runs-on: ubuntu-latest",
        "    permissions:",
        "      contents: read",
        "      id-token: write",
        "    steps:",
        "      - run: echo ok",
        "  apply:",
        "    runs-on: ubuntu-latest",
        "    permissions:",
        "      contents: write",
        "    steps:",
        "      - uses: actions/download-artifact@v4",
        "        with:",
        "          name: patch",
      ].join("\n"),
    );
    const violations = validateThreeJobWorkflowIsolation(badDoc);
    assert.ok(
      violations.some((v) =>
        v.includes("must not execute Claude or Think/monolithic stages"),
      ),
    );
  });

  it("shares Prepare OIDC engine tarball across Think & Apply, isolates ./caller from read-only ./.toheros, and removes legacy orchestrator-* inputs", () => {
    const workflows = [
      { file: "reusable-issue-implement.yml", prefix: "implement" },
      { file: "reusable-pr-revise.yml", prefix: "revise-pr" },
      { file: "reusable-release-promote.yml", prefix: "promote-release" },
    ] as const;

    for (const wf of workflows) {
      const raw = readFileSync(
        join(REPO_ROOT, ".github", "workflows", wf.file),
        "utf8",
      );
      const doc = parseWorkflowYaml(raw);

      // v2: workflow_call.inputs removes deprecated orchestrator-repo and orchestrator-ref (#695)
      const wfInputs = (
        doc.on?.workflow_call as
          | { inputs?: Record<string, unknown> }
          | undefined
      )?.inputs;
      assert.ok(wfInputs, `${wf.file} must declare workflow_call.inputs`);
      assert.equal("orchestrator-repo" in wfInputs, false);
      assert.equal("orchestrator-ref" in wfInputs, false);

      const prepare = doc.jobs?.prepare;
      const think = doc.jobs?.think;
      const apply = doc.jobs?.apply;
      assert.ok(prepare && think && apply);

      // Prepare resolves OIDC with dedicated audience and uploads engine tarball artifact
      const oidcStep = (prepare.steps ?? []).find(
        (s) => s.id === "engine-repo",
      );
      assert.ok(oidcStep, `${wf.file} prepare must resolve engine via OIDC`);
      assert.match(oidcStep.run ?? "", /audience=toheros-engine-ref/);
      assert.match(oidcStep.run ?? "", /job_workflow_ref/);
      assert.match(oidcStep.run ?? "", /job_workflow_sha/);

      const engineArtifactName = `${wf.prefix}-engine-${ghaExpr("github.run_id")}-${ghaExpr("github.run_attempt")}`;
      const expandedPrepare = expandLocalCompositeSteps(prepare, REPO_ROOT);
      const prepUploads = (expandedPrepare.steps ?? []).filter((s) =>
        (s.uses ?? "").startsWith("actions/upload-artifact@"),
      );
      assert.ok(
        prepUploads.some((u) => u.with?.name === engineArtifactName),
        `${wf.file} prepare must upload ${engineArtifactName}`,
      );

      // Both Think and Apply download and extract the exact same Prepare engine artifact (no git fetch in Apply, no id-token in Apply)
      assert.equal("id-token" in ((apply.permissions as object) ?? {}), false);
      for (const [phaseName, job] of [
        ["think", think],
        ["apply", apply],
      ] as const) {
        const dl = (job.steps ?? []).find(
          (s) =>
            (s.uses ?? "").startsWith("actions/download-artifact@") &&
            s.with?.name === engineArtifactName,
        );
        assert.ok(
          dl,
          `${wf.file} ${phaseName} must download ${engineArtifactName}`,
        );
        assert.equal(
          (job.steps ?? []).some((s) => s.id === "engine-app-token"),
          false,
          `${wf.file} ${phaseName} must not re-fetch engine from git`,
        );
      }

      // ./.toheros is populated and made read-only in all 3 jobs, and caller is checked out into ./caller
      for (const [phaseName, job] of [
        ["prepare", prepare],
        ["think", think],
        ["apply", apply],
      ] as const) {
        const jobRaw = JSON.stringify(job);
        assert.match(
          jobRaw,
          /chmod -R a-w.*\$\{GITHUB_WORKSPACE\}\/\.toheros/,
          `${wf.file} ${phaseName} must lock ./.toheros read-only`,
        );
        const expanded = expandLocalCompositeSteps(job, REPO_ROOT);
        const checkoutSteps = (expanded.steps ?? []).filter((s) =>
          (s.uses ?? "").startsWith("actions/checkout@"),
        );
        assert.ok(
          checkoutSteps.some((cs) => cs.with?.path === "caller"),
          `${wf.file} ${phaseName} must checkout caller repository`,
        );
        for (const cs of checkoutSteps) {
          assert.ok(
            cs.with?.path === "caller" ||
              (cs.with?.path === ".toheros-default-config" &&
                cs.with?.ref ===
                  ghaExpr("github.event.repository.default_branch")),
            `${wf.file} ${phaseName} unexpected checkout path: ${String(cs.with?.path)}`,
          );
          assert.equal(cs.with?.["persist-credentials"], false);
        }
        const stageStep = (
          expanded.steps as readonly (YamlObject & { run?: string })[]
        ).find((s) => (s.run ?? "").includes(`src/stages/${wf.prefix}-`));
        assert.equal(
          stageStep?.["working-directory"],
          "caller",
          `${wf.file} ${phaseName} stage must run in working-directory: caller`,
        );
      }
    }
  });
});

describe("3-stage runtime pipelines for revise-pr and promote-release (#476)", () => {
  function configurePrPhaseContainer(
    kind: "prepare" | "think" | "apply",
    env: NodeJS.ProcessEnv,
    opts: { rebaseFails?: boolean; approvedSha?: string },
    logs: {
      apiCalls: string[];
      claudeCalls: string[];
      untrustedGates: string[];
      published: string[];
      statuses: KanbanStatus[];
      prComments: string[];
    },
  ) {
    const c =
      kind === "think" ? buildThinkContainer(env) : buildApplyContainer(env);
    const repo = new RepositorySlug("mamepon-developers/toheros");
    c.rebind<IClientRunContext>(DI_TYPES.ClientRunContext).toConstantValue(
      createMockClientRunContext({
        repository: () => repo,
        runUrl: () =>
          new TextVo(
            "https://github.com/mamepon-developers/toheros/actions/runs/2",
          ),
        outputFilePath: () =>
          env.GITHUB_OUTPUT ? new TextVo(env.GITHUB_OUTPUT) : null,
        readEventPayload: () => null,
        resolveDefaultBranch: async () => new BranchName("develop"),
      }),
    );
    c.rebind<IClientIssueApi>(DI_TYPES.ClientIssueApi).toConstantValue({
      getIssue: async (_r: RepositorySlug, num: IssueNumber) => {
        logs.apiCalls.push(`getIssue:${num.getValue()}`);
        return {
          issueNumber: num,
          nodeId: new TextVo(`I_${num.getValue()}`),
          state: ItemStateVo.Open,
          title: new TextVo("PR target issue"),
          body: new BodyVo("- [x] Done"),
          labels: [
            new LabelName("AI"),
            new LabelName("impact:low"),
            new LabelName("severity:low"),
            new LabelName("status:inreview"),
          ],
          hasParent: new FlagVo(false),
          subIssueCount: new CountVo(0),
        };
      },
      listComments: async () => [],
      listEvents: async () => [],
      getHierarchy: async () => ({
        parent: null,
        subIssues: [],
        parentSubIssues: [],
      }),
    } as unknown as IClientIssueApi);
    c.rebind<IClientPullRequestApi>(
      DI_TYPES.ClientPullRequestApi,
    ).toConstantValue(
      createMockClientPullRequestApi({
        get: async (_r: RepositorySlug, prNumber: PullRequestNumber) => {
          logs.apiCalls.push(`getPr:${prNumber.getValue()}`);
          return {
            pullRequestNumber: prNumber,
            state: ItemStateVo.Open,
            title: new TextVo("feat: PR #50"),
            body: new BodyVo("Closes #476"),
            headBranch: new BranchName("feature/issue-476"),
            baseBranch: new BranchName("develop"),
            labels: [
              new LabelName("AI"),
              new LabelName("auto-release:eligible"),
            ],
            mergeable: new FlagVo(!opts.rebaseFails),
            mergeableState: opts.rebaseFails
              ? PullRequestMergeableStateVo.Dirty
              : PullRequestMergeableStateVo.Clean,
          };
        },
        listReviews: async () => {
          logs.apiCalls.push("listReviews");
          return [
            {
              id: new CountVo(99),
              state: PullRequestReviewStateVo.ChangesRequested,
              body: new BodyVo("Please refine variable name"),
              submittedAt: null,
              htmlUrl: null,
              authorAssociation: AuthorAssociationVo.Owner,
              user: ClientActorVo.fromPlain({ login: "alice", type: "User" }),
            },
            ...(opts.approvedSha
              ? [
                  {
                    id: new CountVo(100),
                    state: PullRequestReviewStateVo.Approved,
                    body: new BodyVo(""),
                    submittedAt: null,
                    htmlUrl: null,
                    authorAssociation: AuthorAssociationVo.Owner,
                    user: ClientActorVo.fromPlain({
                      login: "alice",
                      type: "User",
                    }),
                    commitId: CommitSha.of(opts.approvedSha),
                  },
                ]
              : []),
          ];
        },
        listReviewComments: async () => {
          logs.apiCalls.push("listReviewComments");
          return [];
        },
        listComments: async () => [],
        listFailedCheckRuns: async () => [],
        getSelfAppIdentity: () => null,
        waitForHeadCiState: async () => HeadCiStateVo.Succeeded,
        getCollaboratorPermission: async (_r: RepositorySlug, login: string) =>
          login === "alice"
            ? CollaboratorPermissionVo.Write
            : CollaboratorPermissionVo.None,
        branchExists: async () => false,
      }),
    );
    c.rebind<IClaudeRepository>(DI_TYPES.ClaudeRepository).toConstantValue({
      extractJson: <T>(raw: string) => JSON.parse(raw) as T,
      runAgent: async (o) => {
        logs.claudeCalls.push(`${kind}:agent:${o.promptFileName?.getValue()}`);
      },
      runJson: async <T>(o: Parameters<IClaudeRepository["runJson"]>[0]) => {
        logs.claudeCalls.push(`${kind}:json:${o.promptFileName?.getValue()}`);
        return {
          summary: "Refined variable name per review",
          replies: [],
        } as unknown as T;
      },
    });
    c.rebind<IShellExecutor>(DI_TYPES.ShellExecutor).toConstantValue({
      run: (cmd) => {
        if (opts.rebaseFails && cmd.startsWith("git rebase ")) {
          throw new Error("rebase conflict");
        }
      },
      runUntrusted: (cmd) =>
        logs.untrustedGates.push(`${kind}:untrusted:${cmd}`),
      capture: (cmd) => (cmd.includes("git rev-parse") ? BASE_SHA : "{}"),
      setupPackageManager: () => logs.untrustedGates.push(`${kind}:setupPM`),
      runQualityGates: () => logs.untrustedGates.push(`${kind}:qualityGates`),
    });
    const prPatchText =
      "diff --git a/src/fix.ts b/src/fix.ts\nnew file mode 100644\n--- /dev/null\n+++ b/src/fix.ts\n@@ -0,0 +1 @@\n+export const fixed = true;\n";
    const samplePatch: PatchArtifactDto = {
      baseSha: CommitSha.of(BASE_SHA),
      patch: new TextVo(prPatchText),
      changedFiles: [new TextVo("src/fix.ts")],
      modeChanges: [
        {
          path: new TextVo("src/fix.ts"),
          oldMode: new TextVo("000000"),
          newMode: new TextVo("100644"),
        },
      ],
    };
    c.rebind<IGitWorkspace>(DI_TYPES.GitWorkspace).toConstantValue({
      checkoutBranch: () => {},
      checkoutCommit: () => {},
      remoteBranchSha: () => CommitSha.of(BASE_SHA),
      diffAgainst: () => prPatchText,
      diffWorkingTreeAgainst: () => prPatchText,
      changedFiles: () => ["src/fix.ts"],
      listChangedAndWorkingTreeFiles: () => ["src/fix.ts"],
      fetchBase: () => {},
      diffLastCommit: () => prPatchText,
      changedFilesInLastCommit: () => ["src/fix.ts"],
      conflictedFiles: () => (opts.rebaseFails ? ["src/fix.ts"] : []),
      numstatAgainst: () => "1\t0\tsrc/fix.ts\n",
      hasUncommittedChanges: () => true,
      headSha: () => CommitSha.of(BASE_SHA),
      exportPatch: () => samplePatch,
    });
    if (c.isBound(DI_TYPES.GitPublisher)) {
      c.rebind<IGitPublisher>(DI_TYPES.GitPublisher).toConstantValue({
        applyVerified: (_p, base) => {
          logs.published.push(`applyVerified:${base.getValue()}`);
          return CommitSha.of(NEW_SHA);
        },
        push: (b, rem) => {
          logs.published.push(
            `push:${b.getValue()}:${rem ? rem.getValue() : "-"}`,
          );
        },
        rebaseOnto: () => ({
          branch: new BranchName("feature/issue-476"),
          headSha: CommitSha.of(NEW_SHA),
          rebased: new FlagVo(true),
          conflictedFiles: [],
        }),
      });
    }
    c.rebind<IKanbanPresenter>(DI_TYPES.KanbanPresenter).toConstantValue(
      createMockKanbanPresenter({
        ensureLabel: async () => {},
        syncIssueLabels: async ({ status }) => {
          if (status) logs.statuses.push(status);
        },
      }),
    );
    c.rebind<IIssuePresenter>(DI_TYPES.IssuePresenter).toConstantValue(
      createMockIssuePresenter({
        extractUncheckedChecklist: () => [],
        addLabels: async () => {},
        postWaitComment: async () => {},
        postComment: async () => {},
        closeIssue: async () => {},
      }),
    );
    c.rebind<IPullRequestPresenter>(
      DI_TYPES.PullRequestPresenter,
    ).toConstantValue(
      createMockPullRequestPresenter({
        clearAutoReleaseGateLabels: async () => {},
        setAutoReleaseGateLabel: async () => {},
        postComment: async (
          _r: RepositorySlug,
          _p: PullRequestNumber,
          body: string,
        ) => {
          logs.prComments.push(body);
        },
        replyToReviewComment: async () => {},
        requestReviewers: async () => {},
        squashMerge: async () => {
          logs.published.push("squashMerge");
        },
        pushBranch: () => {},
      }),
    );
    return c;
  }

  it("revise-pr: executes prepare -> think (runs Claude & summarizer without GitPublisher) -> apply (zero Claude/quality-gates)", async () => {
    const dir = mkdtempSync(join(tmpdir(), "wf-revise-3job-"));
    try {
      const outputFile = join(dir, "out.txt");
      writeFileSync(outputFile, "", "utf8");
      const logs = {
        apiCalls: [] as string[],
        claudeCalls: [] as string[],
        untrustedGates: [] as string[],
        published: [] as string[],
        statuses: [] as KanbanStatus[],
        prComments: [] as string[],
      };
      const env: NodeJS.ProcessEnv = {
        STAGE_PR_NUMBER: "50",
        STAGE_REVIEW_ID: "99",
        STAGE_ARTIFACT_DIR: dir,
        GITHUB_OUTPUT: outputFile,
      };

      const prepRes = await runWorkflowStage("revise-pr-prepare", {
        env,
        container: configurePrPhaseContainer("prepare", env, {}, logs),
      });
      assert.equal(prepRes.success, true);
      assert.match(readFileSync(outputFile, "utf8"), /outcome=ready/);
      assert.equal(
        logs.claudeCalls.filter((c) => c.startsWith("prepare:")).length,
        0,
      );
      assert.equal(
        logs.untrustedGates.filter((c) => c.startsWith("prepare:")).length,
        0,
      );

      logs.apiCalls.length = 0;
      const thinkContainer = configurePrPhaseContainer("think", env, {}, logs);
      assert.equal(thinkContainer.isBound(DI_TYPES.GitPublisher), false);
      const thinkRes = await runWorkflowStage("revise-pr-think", {
        env,
        container: thinkContainer,
      });
      assert.equal(thinkRes.success, true);
      assert.deepEqual(logs.apiCalls, []);
      assert.deepEqual(logs.claudeCalls, [
        "think:agent:pr-reviser.md",
        "think:json:revision-summarizer.md",
      ]);

      const applyEnv: NodeJS.ProcessEnv = {
        ...env,
        STAGE_THINK_JOB_RESULT: "success",
      };
      const applyRes = await runWorkflowStage("revise-pr-apply", {
        env: applyEnv,
        container: configurePrPhaseContainer("apply", applyEnv, {}, logs),
      });
      assert.equal(applyRes.success, true);
      assert.equal(
        logs.claudeCalls.filter((c) => c.startsWith("apply:")).length,
        0,
      );
      assert.equal(
        logs.untrustedGates.filter((c) => c.startsWith("apply:")).length,
        0,
      );
      assert.ok(logs.published.includes(`applyVerified:${BASE_SHA}`));
      assert.ok(logs.published.includes(`push:feature/issue-476:${BASE_SHA}`));
      assert.ok(
        logs.prComments.some((c) => c.includes("Refined variable name")),
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("promote-release (conflict): executes prepare -> think (resolves conflict & gates without GitPublisher) -> apply (zero Claude/quality-gates, merges PR)", async () => {
    const dir = mkdtempSync(join(tmpdir(), "wf-promote-3job-"));
    try {
      const outputFile = join(dir, "out.txt");
      writeFileSync(outputFile, "", "utf8");
      const logs = {
        apiCalls: [] as string[],
        claudeCalls: [] as string[],
        untrustedGates: [] as string[],
        published: [] as string[],
        statuses: [] as KanbanStatus[],
        prComments: [] as string[],
      };
      const env: NodeJS.ProcessEnv = {
        STAGE_PR_NUMBER: "50",
        STAGE_ARTIFACT_DIR: dir,
        STAGE_CONFLICT_AI_ENABLED: "true",
        GITHUB_OUTPUT: outputFile,
      };

      const prepContainer = configurePrPhaseContainer(
        "prepare",
        env,
        { rebaseFails: true },
        logs,
      );
      const prepRes = await runWorkflowStage("promote-release-prepare", {
        env,
        container: prepContainer,
      });
      assert.equal(prepRes.success, true);
      assert.match(readFileSync(outputFile, "utf8"), /outcome=ready/);
      assert.equal(
        logs.claudeCalls.filter((c) => c.startsWith("prepare:")).length,
        0,
      );
      assert.equal(
        logs.untrustedGates.filter((c) => c.startsWith("prepare:")).length,
        0,
      );

      // Write dummy workspace file without conflict markers for conflict-resolver check
      const resolvedFile = join(dir, "resolved.ts");
      writeFileSync(resolvedFile, "export const fixed = true;\n", "utf8");
      const prevCwd = process.cwd();
      mkdirSyncForTestFile(dir, "src/fix.ts", "export const fixed = true;\n");

      logs.apiCalls.length = 0;
      const thinkContainer = configurePrPhaseContainer(
        "think",
        env,
        { rebaseFails: true },
        logs,
      );
      assert.equal(thinkContainer.isBound(DI_TYPES.GitPublisher), false);
      let thinkRes: Awaited<ReturnType<typeof runWorkflowStage>>;
      try {
        process.chdir(dir);
        thinkRes = await runWorkflowStage("promote-release-think", {
          env,
          container: thinkContainer,
        });
      } finally {
        process.chdir(prevCwd);
      }
      assert.equal(thinkRes.success, true);
      assert.deepEqual(logs.apiCalls, []);
      assert.deepEqual(logs.claudeCalls, ["think:agent:conflict-resolver.md"]);
      assert.deepEqual(logs.untrustedGates, [
        "think:setupPM",
        "think:qualityGates",
      ]);

      const applyEnv: NodeJS.ProcessEnv = {
        ...env,
        STAGE_THINK_JOB_RESULT: "success",
      };
      const applyRes = await runWorkflowStage("promote-release-apply", {
        env: applyEnv,
        container: configurePrPhaseContainer(
          "apply",
          applyEnv,
          { approvedSha: BASE_SHA },
          logs,
        ),
      });
      assert.equal(applyRes.success, true);
      assert.equal(
        logs.claudeCalls.filter((c) => c.startsWith("apply:")).length,
        0,
      );
      assert.equal(
        logs.untrustedGates.filter((c) => c.startsWith("apply:")).length,
        0,
      );
      assert.ok(logs.published.includes(`applyVerified:${BASE_SHA}`));
      assert.ok(logs.published.includes(`push:feature/issue-476:${BASE_SHA}`));
      assert.ok(logs.published.includes("squashMerge"));
      assert.ok(logs.statuses.includes(KanbanStatus.Release));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("4-stage runtime pipelines with decide stage (#886)", () => {
  it("implement: decide が outcome=wait のとき think を起動せず apply が decision-result.json から Wait 退避し、push を行わない", async () => {
    const dir = mkdtempSync(join(tmpdir(), "wf-impl-4job-wait-"));
    try {
      const outFile = join(dir, "out.txt");
      writeFileSync(outFile, "", "utf8");
      const env: NodeJS.ProcessEnv = {
        STAGE_ISSUE_NUMBER: "886",
        STAGE_ARTIFACT_DIR: dir,
        GITHUB_OUTPUT: outFile,
      };
      const repo = new RepositorySlug("mamepon-developers/toheros");
      const statuses: KanbanStatus[] = [];
      const waitComments: string[] = [];
      const published: string[] = [];

      const bindCommon = (
        c:
          | ReturnType<typeof buildApplyContainer>
          | ReturnType<typeof buildDecideContainer>,
      ) => {
        c.rebind<IClientRunContext>(DI_TYPES.ClientRunContext).toConstantValue(
          createMockClientRunContext({
            repository: () => repo,
            runUrl: () => new TextVo("https://github.com/o/r/actions/runs/1"),
            outputFilePath: () => new TextVo(outFile),
            readEventPayload: () => null,
            resolveDefaultBranch: async () => new BranchName("develop"),
          }),
        );
        c.rebind<IClientIssueApi>(DI_TYPES.ClientIssueApi).toConstantValue({
          getIssue: async (_r: RepositorySlug, num: IssueNumber) => ({
            issueNumber: num,
            nodeId: new TextVo(`I_${num.getValue()}`),
            state: ItemStateVo.Open,
            title: new TextVo("Protected change"),
            body: new BodyVo("- [ ] Modify workflow"),
            labels: [
              new LabelName("AI"),
              new LabelName("impact:low"),
              new LabelName("severity:low"),
              new LabelName("status:ready"),
            ],
            hasParent: new FlagVo(false),
            subIssueCount: new CountVo(0),
          }),
          listComments: async () => [],
          listEvents: async () => [],
          getHierarchy: async () => ({
            parent: null,
            subIssues: [],
            parentSubIssues: [],
          }),
        } as unknown as IClientIssueApi);
        c.rebind<IClientPullRequestApi>(
          DI_TYPES.ClientPullRequestApi,
        ).toConstantValue(
          createMockClientPullRequestApi({
            findOpenByHead: async () => null,
            branchExists: async () => true,
            listTags: async () => [],
          }),
        );
        return c;
      };

      const prepContainer = bindCommon(buildApplyContainer(env));
      prepContainer
        .rebind<IGitWorkspace>(DI_TYPES.GitWorkspace)
        .toConstantValue(
          createMockGitWorkspace({
            checkoutBranch: () => {},
            remoteBranchSha: () => null,
            diffAgainst: () => "",
            diffWorkingTreeAgainst: () => "",
            changedFiles: () => [],
            fetchBase: () => {},
            diffLastCommit: () => "",
            changedFilesInLastCommit: () => [],
            conflictedFiles: () => [],
            numstatAgainst: () => "",
            hasUncommittedChanges: () => false,
            headSha: () => CommitSha.of(BASE_SHA),
            exportPatch: () => {
              throw new Error("unused");
            },
          }),
        );
      const prepRes = await runWorkflowStage("implement-prepare", {
        env,
        container: prepContainer,
      });
      assert.equal(prepRes.success, true);

      writeFileSync(outFile, "", "utf8");
      const decideContainer = bindCommon(buildDecideContainer(env));
      assert.equal(decideContainer.isBound(DI_TYPES.GitPublisher), false);
      assert.equal(decideContainer.isBound(DI_TYPES.GitWorkspace), false);
      decideContainer
        .rebind<IClaudeRepository>(DI_TYPES.ClaudeRepository)
        .toConstantValue({
          extractJson: <T>(raw: string) => JSON.parse(raw) as T,
          runAgent: async () => {
            throw new Error("decide must not call runAgent");
          },
          runJson: async <T>() =>
            ({
              can_implement: false,
              should_wait: true,
              touches_protected_paths: false,
              estimated_impact: "Low",
              estimated_severity: "Low",
              candidate_paths: [],
              reason: "仕様の不明点があるため人間判断が必要です。",
            }) as unknown as T,
        });
      const decideRes = await runWorkflowStage("implement-decide", {
        env,
        container: decideContainer,
      });
      assert.equal(decideRes.success, true);
      assert.match(readFileSync(outFile, "utf8"), /outcome=wait/);

      // Think is skipped because outcome == 'wait'; Apply runs with STAGE_THINK_JOB_RESULT=skipped
      const applyEnv: NodeJS.ProcessEnv = {
        ...env,
        STAGE_DECIDE_JOB_RESULT: "success",
        STAGE_THINK_JOB_RESULT: "skipped",
      };
      const applyContainer = bindCommon(buildApplyContainer(applyEnv));
      applyContainer
        .rebind<IGitPublisher>(DI_TYPES.GitPublisher)
        .toConstantValue({
          applyVerified: () => {
            published.push("applyVerified");
            return CommitSha.of(NEW_SHA);
          },
          push: () => {
            published.push("push");
          },
          rebaseOnto: () => {
            throw new Error("unused");
          },
        });
      applyContainer
        .rebind<IKanbanPresenter>(DI_TYPES.KanbanPresenter)
        .toConstantValue(
          createMockKanbanPresenter({
            ensureLabel: async () => {},
            syncIssueLabels: async ({ status }) => {
              if (status) statuses.push(status);
            },
          }),
        );
      applyContainer
        .rebind<IIssuePresenter>(DI_TYPES.IssuePresenter)
        .toConstantValue(
          createMockIssuePresenter({
            postWaitComment: async (
              _r: RepositorySlug,
              _n: IssueNumber,
              reason: string,
            ) => {
              waitComments.push(reason);
            },
          }),
        );
      applyContainer
        .rebind<IPullRequestPresenter>(DI_TYPES.PullRequestPresenter)
        .toConstantValue(
          createMockPullRequestPresenter({
            setAutoReleaseGateLabel: async () => {},
          }),
        );

      writeFileSync(outFile, "", "utf8");
      const applyRes = await runWorkflowStage("implement-apply", {
        env: applyEnv,
        container: applyContainer,
      });
      assert.equal(applyRes.success, true);
      assert.match(readFileSync(outFile, "utf8"), /outcome=escalated_wait/);
      assert.deepEqual(published, []);
      assert.deepEqual(statuses, [KanbanStatus.Wait]);
      assert.equal(waitComments.length, 1);
      assert.match(
        waitComments[0] ?? "",
        /仕様の不明点があるため人間判断が必要です。/,
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

function mkdirSyncForTestFile(baseDir: string, relPath: string, body: string) {
  const full = join(baseDir, relPath);
  const idx = full.lastIndexOf("/");
  if (idx > 0) mkdirSync(full.slice(0, idx), { recursive: true });
  writeFileSync(full, body, "utf8");
}

describe("reusable-pr-review.yml / reusable-release-promote.yml の品質ゲート分離 (#893)", () => {
  const QUALITY_GATE_PATTERN =
    /\bpnpm\s+(?:install|i|lint|typecheck|build|test)\b|\bnpm\s+(?:ci|install|run|test)\b|smoke-?test|commands\.(?:install|lint|typecheck|build|test|smokeTest)|--frozen-lockfile/i;

  const loadDoc = (file: string) =>
    parseWorkflowYaml(
      readFileSync(join(REPO_ROOT, ".github", "workflows", file), "utf8"),
    );

  // エンジン自身の依存導入（prepare-trusted-stage / prepare-isolated-stage composite）は対象リポジトリの品質ゲートではないため、展開せず workflow 直下の step のみ検査する。
  const qualityGateSteps = (
    job: NonNullable<ReturnType<typeof loadDoc>["jobs"]>[string],
  ) =>
    (job.steps ?? []).filter((s) =>
      QUALITY_GATE_PATTERN.test(`${s.name ?? ""}\n${s.run ?? ""}`),
    );

  it("reusable-release-promote.yml の apply ジョブに品質ゲート step が無い", () => {
    const apply = loadDoc("reusable-release-promote.yml").jobs?.apply;
    assert.ok(apply);
    assert.deepEqual(
      qualityGateSteps(apply).map((s) => s.name),
      [],
    );
  });

  // 3 ジョブ化（親 Project #876 の子 Issue 4: resolve-lock / think / apply）
  const reviewGateDoc = loadDoc("reusable-pr-review.yml");
  const isThreeJob = ["resolve-lock", "think", "apply"].every(
    (id) => reviewGateDoc.jobs?.[id] !== undefined,
  );

  it("reusable-pr-review.yml が validateThreeJobWorkflowIsolation の違反ゼロである", {
    skip: !isThreeJob,
  }, () => {
    assert.deepEqual(
      validateThreeJobWorkflowIsolation(reviewGateDoc, {
        repoRoot: REPO_ROOT,
        prepareJobId: "resolve-lock",
        allowOidcInThink: true,
        allowPrepareEngineOidc: true,
      }),
      [],
    );
  });

  it("reusable-pr-review.yml の apply ジョブに品質ゲート step が無い", {
    skip: !isThreeJob,
  }, () => {
    const apply = reviewGateDoc.jobs?.apply;
    assert.ok(apply);
    assert.deepEqual(
      qualityGateSteps(apply).map((s) => s.name),
      [],
    );
  });

  it("reusable-pr-review.yml の think ジョブに secrets / 書き込みトークンが無く credential helper が false である", {
    skip: !isThreeJob,
  }, () => {
    const think = reviewGateDoc.jobs?.think;
    assert.ok(think);
    const expanded = expandLocalCompositeSteps(think, REPO_ROOT);
    const serialized = JSON.stringify(think);
    assert.doesNotMatch(serialized, /secrets\./);
    assert.doesNotMatch(
      serialized,
      /PROJECT_PAT|GH_APP_PRIVATE_KEY|create-github-app-token|app-token/,
    );
    assert.doesNotMatch(
      JSON.stringify(expanded),
      /\bsecrets\.|PROJECT_PAT|GH_APP_PRIVATE_KEY/,
    );
    for (const step of think.steps ?? []) {
      const helper = step.with?.["configure-credential-helper"];
      if (helper !== undefined) assert.equal(String(helper), "false");
    }
    assert.doesNotMatch(JSON.stringify(expanded), /credential\.helper/);
    assert.deepEqual(think.permissions, {
      contents: "read",
      "id-token": "write",
    });
  });

  it("4 つの複数ジョブ reusable が初段で 1 回だけ esbuild バンドルを生成し node_modules 非同梱 artifact を配布して後続の pnpm install / tsx を廃止する (#1006)", () => {
    const specs = [
      {
        file: "reusable-pr-review.yml",
        initJob: "resolve-lock",
        downstream: ["think", "apply"],
      },
      {
        file: "reusable-issue-implement.yml",
        initJob: "prepare",
        downstream: ["decide", "think", "apply"],
      },
      {
        file: "reusable-pr-revise.yml",
        initJob: "prepare",
        downstream: ["decide", "think", "apply"],
      },
      {
        file: "reusable-release-promote.yml",
        initJob: "prepare",
        downstream: ["think", "apply", "advance-parent"],
      },
    ] as const;

    for (const spec of specs) {
      const doc = loadDoc(spec.file);
      assert.deepEqual(
        validateThreeJobWorkflowIsolation(doc, {
          repoRoot: REPO_ROOT,
          prepareJobId: spec.initJob,
          allowOidcInThink: true,
          allowPrepareEngineOidc: true,
        }),
        [],
        spec.file,
      );
      const expandedInit = expandLocalCompositeSteps(
        doc.jobs?.[spec.initJob] ?? {},
        REPO_ROOT,
      );
      const archiveSteps = (expandedInit.steps ?? []).filter((s) =>
        (s.run ?? "").includes("scripts/bundle-engine.mjs"),
      );
      assert.equal(
        archiveSteps.length,
        1,
        `${spec.file} must bundle once in ${spec.initJob}`,
      );
      const archiveRun = archiveSteps[0]?.run ?? "";
      assert.doesNotMatch(archiveRun, /git\s+.*\barchive\b/, spec.file);
      assert.match(
        archiveRun,
        /dist\/bundled\s+\.github\/actions\s+prompts\s+templates/,
        spec.file,
      );
      assert.doesNotMatch(archiveRun, /node_modules/, spec.file);

      for (const jobId of spec.downstream) {
        const job = doc.jobs?.[jobId];
        assert.ok(job, `${spec.file} missing ${jobId}`);
        const expandedDown = expandLocalCompositeSteps(job, REPO_ROOT);
        assert.equal(
          (expandedDown.steps ?? []).some((s) =>
            (s.run ?? "").includes("scripts/bundle-engine.mjs"),
          ),
          false,
          `${spec.file} ${jobId} must not re-bundle`,
        );
        const extractStep = (job.steps ?? []).find(
          (s) => s.name === "Extract Prepared AI Loop Engine Modules",
        );
        assert.ok(extractStep?.run, `${spec.file} ${jobId} extract step`);
        assert.match(extractStep.run, /dist\/bundled\/ENGINE_SHA/);
        assert.match(extractStep.run, /\[ -d "\$\{DEST\}\/node_modules" \]/);
      }
    }

    // End-to-end bash simulation: initial archive -> downstream extract -> stage-prep & resolve-cache without corepack / pnpm / tsx
    const rgDoc = loadDoc("reusable-pr-review.yml");
    const rgInitExpanded = expandLocalCompositeSteps(
      rgDoc.jobs?.["resolve-lock"] ?? {},
      REPO_ROOT,
    );
    const archiveRun =
      (rgInitExpanded.steps ?? []).find(
        (s) => s.name === "Archive Prepared Engine Modules",
      )?.run ?? "";
    const extractRun =
      (rgDoc.jobs?.think?.steps ?? []).find(
        (s) => s.name === "Extract Prepared AI Loop Engine Modules",
      )?.run ?? "";
    const setupDoc = parseWorkflowYaml(
      readFileSync(
        join(
          REPO_ROOT,
          ".github",
          "actions",
          "prepare-isolated-stage",
          "action.yml",
        ),
        "utf8",
      ),
    ) as {
      runs?: { steps?: Array<{ name?: string; id?: string; run?: string }> };
    };
    const installRun =
      (setupDoc.runs?.steps ?? []).find(
        (s) => s.name === "Install AI Loop Engine Dependencies",
      )?.run ?? "";
    const cacheRun =
      (setupDoc.runs?.steps ?? []).find((s) => s.id === "cache-config")?.run ??
      "";

    const sandbox = mkdtempSync(join(tmpdir(), "wf-bundle-e2e-"));
    try {
      const initTemp = join(sandbox, "init-temp");
      const initEngine = join(initTemp, "toheros-engine");
      mkdirSync(initEngine, { recursive: true });
      for (const entry of [
        ".github",
        "core",
        "prompts",
        "scripts",
        "src",
        "templates",
        "package.json",
        "pnpm-lock.yaml",
        "tsconfig.json",
      ]) {
        cpSync(join(REPO_ROOT, entry), join(initEngine, entry), {
          recursive: true,
        });
      }
      execFileSync("git", ["init", "-q"], { cwd: initEngine });
      execFileSync("git", ["add", "."], { cwd: initEngine });
      execFileSync(
        "git",
        [
          "-c",
          "user.name=test",
          "-c",
          "user.email=test@example.com",
          "commit",
          "-qm",
          "engine",
        ],
        { cwd: initEngine },
      );
      const engineSha = execFileSync("git", ["rev-parse", "HEAD"], {
        cwd: initEngine,
        encoding: "utf8",
      }).trim();
      cpSync(
        join(REPO_ROOT, "node_modules"),
        join(initEngine, "node_modules"),
        {
          recursive: true,
          verbatimSymlinks: true,
        },
      );

      execFileSync("bash", ["-euo", "pipefail", "-c", archiveRun], {
        env: {
          ...process.env,
          RUNNER_TEMP: initTemp,
          ENGINE_REPO: "mamepon-developers/toheros",
          ENGINE_REF: "refs/tags/v2.9.0",
          ENGINE_SHA: engineSha,
        },
      });
      const tarPath = join(
        initTemp,
        "toheros-artifacts",
        "engine",
        "toheros-engine.tar",
      );
      const tarEntries = execFileSync("tar", ["-tf", tarPath], {
        encoding: "utf8",
      });
      assert.match(tarEntries, /^dist\/bundled\/stages\/resolve-cache\.mjs$/m);
      assert.match(tarEntries, /^dist\/bundled\/ENGINE_SHA$/m);
      assert.match(
        tarEntries,
        /^\.github\/actions\/prepare-trusted-stage\/action\.yml$/m,
      );
      assert.match(
        tarEntries,
        /^\.github\/actions\/prepare-isolated-stage\/action\.yml$/m,
      );
      assert.match(
        tarEntries,
        /^\.github\/actions\/archive-engine\/action\.yml$/m,
      );
      assert.match(tarEntries, /^prompts\/implementer\.md$/m);
      assert.match(tarEntries, /^templates\/github\/pull-request\/body\.md$/m);
      assert.doesNotMatch(tarEntries, /node_modules|pnpm-lock\.yaml|^src\//m);

      // Downstream job extraction + prepare-isolated-stage with poison shims for npm / corepack / pnpm / tsx
      const downTemp = join(sandbox, "down-temp");
      const downWorkspace = join(sandbox, "down-ws");
      const callerDir = join(downWorkspace, "caller");
      const fakeBin = join(sandbox, "poison-bin");
      mkdirSync(join(downTemp, "toheros-artifacts", "engine"), {
        recursive: true,
      });
      mkdirSync(join(callerDir, ".github"), { recursive: true });
      mkdirSync(fakeBin, { recursive: true });
      cpSync(
        join(initTemp, "toheros-artifacts", "engine"),
        join(downTemp, "toheros-artifacts", "engine"),
        { recursive: true },
      );
      writeFileSync(
        join(callerDir, ".github", "toheros.config.json"),
        JSON.stringify({ packageManager: "pnpm@10.11.0" }),
      );
      writeFileSync(
        join(callerDir, "pnpm-lock.yaml"),
        "lockfileVersion: '9.0'\n",
      );
      for (const tool of ["npm", "corepack", "pnpm", "tsx"]) {
        const shim = join(fakeBin, tool);
        writeFileSync(shim, "#!/usr/bin/env bash\nexit 99\n");
        chmodSync(shim, 0o755);
      }

      const downOut = join(sandbox, "github-output.txt");
      writeFileSync(downOut, "");
      const downEnv: NodeJS.ProcessEnv = {
        ...process.env,
        RUNNER_TEMP: downTemp,
        GITHUB_WORKSPACE: downWorkspace,
        GITHUB_OUTPUT: downOut,
        STAGE_CONFIG_PATH: ".github/toheros.config.json",
        PATH: `${fakeBin}${delimiter}${dirname(process.execPath)}${delimiter}${process.env.PATH ?? ""}`,
      };
      execFileSync("bash", ["-euo", "pipefail", "-c", extractRun], {
        env: downEnv,
      });
      assert.equal(
        existsSync(join(downTemp, "toheros-engine", "node_modules")),
        false,
      );
      execFileSync("bash", ["-euo", "pipefail", "-c", installRun], {
        cwd: callerDir,
        env: downEnv,
      });
      execFileSync("bash", ["-euo", "pipefail", "-c", cacheRun], {
        cwd: callerDir,
        env: downEnv,
      });
      assert.match(readFileSync(downOut, "utf8"), /^pm-enabled=true$/m);

      // Tampered revision SHA in downstream job must fail closed
      const tamperTemp = join(sandbox, "tamper-temp");
      mkdirSync(join(tamperTemp, "toheros-artifacts", "engine"), {
        recursive: true,
      });
      cpSync(
        tarPath,
        join(tamperTemp, "toheros-artifacts", "engine", "toheros-engine.tar"),
      );
      writeFileSync(
        join(tamperTemp, "toheros-artifacts", "engine", "toheros-engine.rev"),
        `mamepon-developers/toheros@refs/tags/v2.9.0 (${"0".repeat(40)})\n`,
      );
      assert.throws(() =>
        execFileSync("bash", ["-euo", "pipefail", "-c", extractRun], {
          env: {
            ...downEnv,
            RUNNER_TEMP: tamperTemp,
            GITHUB_WORKSPACE: join(sandbox, "tamper-ws"),
          },
          stdio: "pipe",
        }),
      );
    } finally {
      execFileSync("chmod", ["-R", "u+w", sandbox]);
      rmSync(sandbox, { recursive: true, force: true });
    }
  });

  it("enforces trust-boundary isolation on prepare-isolated-stage, credential rules on prepare-trusted-stage, and upload rules on archive-engine (#990)", () => {
    const readActionRaw = (name: string) =>
      readFileSync(
        join(REPO_ROOT, ".github", "actions", name, "action.yml"),
        "utf8",
      );

    // 1. prepare-isolated-stage: zero auth inputs, zero app-token / credential.helper / cache-save
    const isoRaw = readActionRaw("prepare-isolated-stage");
    const isoDoc = parseWorkflowYaml(isoRaw) as YamlObject;
    const isoInputs = Object.keys((isoDoc.inputs as YamlObject) ?? {});
    for (const f of "app-id private-key token fallback-pat".split(" ")) {
      assert.equal(isoInputs.includes(f), false, f);
    }
    assert.doesNotMatch(
      isoRaw,
      /actions\/create-github-app-token|credential\.helper|actions\/cache@|actions\/cache\/save@|\b(?:GH_TOKEN|GITHUB_TOKEN|PROJECT_PAT|GH_APP_PRIVATE_KEY|ANTHROPIC_API_KEY|DEPLOY_SSH_)/,
    );
    for (const st of ((isoDoc.runs as YamlObject)?.steps ?? []) as Array<{
      uses?: string;
    }>) {
      if (st.uses) assert.match(st.uses, /@[0-9a-f]{40}$/);
      if ((st.uses ?? "").startsWith("actions/cache")) {
        assert.match(st.uses ?? "", /^actions\/cache\/restore@[0-9a-f]{40}$/);
      }
    }

    // 2. prepare-trusted-stage: zero ANTHROPIC_API_KEY / DEPLOY_SSH_*, SHA-pinned steps
    const trustedRaw = readActionRaw("prepare-trusted-stage");
    assert.doesNotMatch(trustedRaw, /\bANTHROPIC_API_KEY\b|\bDEPLOY_SSH_/);
    const trustedDoc = parseWorkflowYaml(trustedRaw) as YamlObject;
    for (const st of ((trustedDoc.runs as YamlObject)?.steps ?? []) as Array<{
      uses?: string;
    }>) {
      if (st.uses) assert.match(st.uses, /@[0-9a-f]{40}$/);
    }

    // 3. archive-engine: retention-days: 1, if-no-files-found: error, tar + rev paths
    const archiveDoc = parseWorkflowYaml(
      readActionRaw("archive-engine"),
    ) as YamlObject;
    const archiveUpload = (
      ((archiveDoc.runs as YamlObject)?.steps ?? []) as Array<{
        uses?: string;
        with?: Record<string, unknown>;
      }>
    ).find((s) => (s.uses ?? "").startsWith("actions/upload-artifact@"));
    assert.ok(archiveUpload);
    assert.match(archiveUpload.uses ?? "", /@[0-9a-f]{40}$/);
    assert.equal(archiveUpload.with?.["retention-days"], 1);
    assert.equal(archiveUpload.with?.["if-no-files-found"], "error");
    assert.match(String(archiveUpload.with?.path ?? ""), /toheros-engine\.tar/);
    assert.match(String(archiveUpload.with?.path ?? ""), /toheros-engine\.rev/);

    // 4. End-to-end 4-job expansion with new actions satisfies validateThreeJobWorkflowIsolation
    const gha = (s: string) => `${"$"}{{ ${s} }}`;
    const dl =
      "actions/download-artifact@d3f86a106a0bac45b974a628896c90dbdf5c8093";
    const trustedCall = [
      "      - id: env",
      "        uses: ./.toheros/.github/actions/prepare-trusted-stage",
      `        with: { app-id: '${gha("inputs.gh-app-id")}', private-key: '${gha("secrets.GH_APP_PRIVATE_KEY")}', fallback-pat: '${gha("secrets.PROJECT_PAT")}', fetch-depth: "0" }`,
    ].join("\n");
    const syntheticWf = parseWorkflowYaml(
      [
        "name: synthetic-new-actions",
        "jobs:",
        "  prepare:",
        "    permissions: { contents: read, id-token: write }",
        "    steps:",
        "      - id: engine-repo",
        '        run: echo "audience=toheros-engine-ref"',
        trustedCall,
        "      - uses: ./.toheros/.github/actions/run-stage",
        `        with: { stage: implement-prepare, github-token: '${gha("steps.env.outputs.github-token")}' }`,
        "      - uses: ./.toheros/.github/actions/archive-engine",
        `        with: { artifact-name: implement-engine-1-1, engine-repo: o/r, engine-ref: refs/tags/v2.11.0, engine-sha: "${"a".repeat(40)}" }`,
        "  decide:",
        "    permissions: { contents: read, id-token: write }",
        "    steps:",
        "      - id: iso",
        "        uses: ./.toheros/.github/actions/prepare-isolated-stage",
        '        with: { checkout-caller: "false", cache-pm: "false", context-artifact-name: implement-prepare-1-1 }',
        "      - uses: ./.toheros/.github/actions/run-stage",
        `        with: { stage: implement-decide, claude-prefix: '${gha("steps.iso.outputs.claude-prefix")}' }`,
        "  think:",
        "    permissions: { contents: read, id-token: write }",
        "    steps:",
        "      - id: iso",
        "        uses: ./.toheros/.github/actions/prepare-isolated-stage",
        "        with: { context-artifact-name: implement-prepare-1-1 }",
        "      - uses: ./.toheros/.github/actions/run-stage",
        `        with: { stage: implement-think, claude-prefix: '${gha("steps.iso.outputs.claude-prefix")}' }`,
        "  apply:",
        "    permissions: { contents: read }",
        "    steps:",
        `      - uses: ${dl}`,
        "        with: { name: implement-engine-1-1 }",
        trustedCall,
        `      - uses: ${dl}`,
        "        with: { name: implement-think-1-1 }",
        "      - uses: ./.toheros/.github/actions/run-stage",
        `        with: { stage: implement-apply, github-token: '${gha("steps.env.outputs.github-token")}' }`,
      ].join("\n"),
    );
    assert.deepEqual(
      validateThreeJobWorkflowIsolation(syntheticWf, {
        repoRoot: REPO_ROOT,
        allowOidcInThink: true,
        allowPrepareEngineOidc: true,
      }),
      [],
    );
    const expDecide = expandLocalCompositeSteps(
      syntheticWf.jobs?.decide ?? {},
      REPO_ROOT,
    );
    const expThink = expandLocalCompositeSteps(
      syntheticWf.jobs?.think ?? {},
      REPO_ROOT,
    );
    assert.equal(
      (expDecide.steps ?? []).some((s) =>
        (s.uses ?? "").startsWith("actions/checkout@"),
      ),
      false,
    );
    assert.match(JSON.stringify(expDecide), /\$\{GITHUB_WORKSPACE\}\/caller/);
    assert.equal(
      (expDecide.steps ?? []).filter((s) =>
        (s.uses ?? "").startsWith("actions/cache"),
      ).length,
      1,
    );
    assert.equal(
      (expThink.steps ?? []).filter((s) =>
        (s.uses ?? "").startsWith("actions/checkout@"),
      )[0]?.with?.path,
      "caller",
    );
    assert.equal(
      (expThink.steps ?? []).filter((s) =>
        (s.uses ?? "").startsWith("actions/cache"),
      ).length,
      2,
    );
  });

  it("reusable-issue-implement.yml が新 4 action のみを使用し先頭ジョブのみ fetch・隔離境界維持・大幅な行数削減を満たす (#992)", () => {
    const src = readFileSync(
      join(REPO_ROOT, ".github", "workflows", "reusable-issue-implement.yml"),
      "utf8",
    );
    const lines = src.trimEnd().split("\n").length;
    assert.ok(lines < 516, `expected < 516 lines, got ${lines}`);
    assert.doesNotMatch(
      src,
      /\.\/\.toheros\/\.github\/actions\/(?:app-token|checkout-target|setup-engine)\b/,
    );
    const doc = parseWorkflowYaml(src);
    const jobs = doc.jobs ?? {};
    assert.ok(
      (jobs.prepare?.steps ?? []).some(
        (s) => s.uses === "./.toheros/.github/actions/prepare-trusted-stage",
      ),
    );
    assert.ok(
      (jobs.prepare?.steps ?? []).some(
        (s) => s.uses === "./.toheros/.github/actions/archive-engine",
      ),
    );
    for (const isoId of ["decide", "think"] as const) {
      const steps = jobs[isoId]?.steps ?? [];
      assert.equal(
        steps.some((s) => s.id === "engine-repo"),
        false,
        isoId,
      );
      assert.ok(
        steps.some(
          (s) => s.uses === "./.toheros/.github/actions/prepare-isolated-stage",
        ),
        isoId,
      );
    }
    assert.equal(
      (jobs.apply?.steps ?? []).some((s) => s.id === "engine-repo"),
      false,
    );
    assert.ok(
      (jobs.apply?.steps ?? []).some(
        (s) => s.uses === "./.toheros/.github/actions/prepare-trusted-stage",
      ),
    );
  });

  it("reusable-pr-revise.yml が新 4 action のみを使用し先頭ジョブのみ fetch・隔離境界維持・大幅な行数削減を満たす (#993)", () => {
    const src = readFileSync(
      join(REPO_ROOT, ".github", "workflows", "reusable-pr-revise.yml"),
      "utf8",
    );
    const lines = src.trimEnd().split("\n").length;
    assert.ok(lines < 525, `expected < 525 lines, got ${lines}`);
    assert.doesNotMatch(
      src,
      /\.\/\.toheros\/\.github\/actions\/(?:app-token|checkout-target|setup-engine)\b/,
    );
    const jobs = parseWorkflowYaml(src).jobs ?? {};
    const hasAction = (id: string, name: string) =>
      (jobs[id]?.steps ?? []).some(
        (s) => s.uses === `./.toheros/.github/actions/${name}`,
      );
    assert.ok(hasAction("prepare", "prepare-trusted-stage"));
    assert.ok(hasAction("prepare", "archive-engine"));
    assert.ok(hasAction("decide", "prepare-isolated-stage"));
    assert.ok(hasAction("think", "prepare-isolated-stage"));
    assert.ok(hasAction("apply", "prepare-trusted-stage"));
    for (const id of ["decide", "think", "apply"]) {
      assert.equal(
        (jobs[id]?.steps ?? []).some((s) => s.id === "engine-repo"),
        false,
        id,
      );
    }
  });

  it("reusable-pr-review.yml / reusable-release-deploy.yml が新 composite action へ移行し DEPLOY_SSH_* 境界と合計行数削減を満たす (#994)", () => {
    const readWf = (f: string) =>
      readFileSync(join(REPO_ROOT, ".github", "workflows", f), "utf8");
    const rgSrc = readWf("reusable-pr-review.yml");
    const dlSrc = readWf("reusable-release-deploy.yml");
    const totalLines =
      rgSrc.trimEnd().split("\n").length + dlSrc.trimEnd().split("\n").length;
    assert.ok(totalLines < 701, `expected < 701 lines, got ${totalLines}`);
    for (const [f, src] of [
      ["reusable-pr-review.yml", rgSrc],
      ["reusable-release-deploy.yml", dlSrc],
    ] as const) {
      assert.doesNotMatch(
        src,
        /\.\/\.toheros\/\.github\/actions\/(?:app-token|checkout-target|setup-engine)\b/,
        f,
      );
    }
    const rgJobs = parseWorkflowYaml(rgSrc).jobs ?? {};
    const hasRg = (id: string, name: string) =>
      (rgJobs[id]?.steps ?? []).some(
        (s) => s.uses === `./.toheros/.github/actions/${name}`,
      );
    assert.ok(hasRg("resolve-lock", "prepare-trusted-stage"));
    assert.ok(hasRg("resolve-lock", "archive-engine"));
    assert.ok(hasRg("think", "prepare-isolated-stage"));
    assert.ok(hasRg("apply", "prepare-trusted-stage"));
    for (const id of ["think", "apply"]) {
      assert.equal(
        (rgJobs[id]?.steps ?? []).some((s) => s.id === "engine-repo"),
        false,
      );
    }
    const dlJobs = parseWorkflowYaml(dlSrc).jobs ?? {};
    for (const id of [
      "deploy-verify-and-loop",
      "deploy-verify-and-loop-protected",
    ]) {
      const prep = (dlJobs[id]?.steps ?? []).find(
        (s) => s.uses === "./.toheros/.github/actions/prepare-trusted-stage",
      );
      assert.ok(prep, id);
      assert.doesNotMatch(
        JSON.stringify(prep),
        /DEPLOY_SSH_|ANTHROPIC_API_KEY/,
      );
    }
  });

  it("reusable-release-promote.yml が新 4 action のみを使用し先頭ジョブのみ fetch・隔離境界維持・大幅な行数削減を満たす (#997)", () => {
    const src = readFileSync(
      join(REPO_ROOT, ".github", "workflows", "reusable-release-promote.yml"),
      "utf8",
    );
    const lines = src.trimEnd().split("\n").length;
    assert.ok(lines < 503, `expected < 503 lines, got ${lines}`);
    assert.doesNotMatch(
      src,
      /\.\/\.toheros\/\.github\/actions\/(?:app-token|checkout-target|setup-engine)\b/,
    );
    const jobs = parseWorkflowYaml(src).jobs ?? {};
    const hasAction = (id: string, name: string) =>
      (jobs[id]?.steps ?? []).some(
        (s) => s.uses === `./.toheros/.github/actions/${name}`,
      );
    assert.ok(hasAction("prepare", "prepare-trusted-stage"));
    assert.ok(hasAction("prepare", "archive-engine"));
    assert.ok(hasAction("think", "prepare-isolated-stage"));
    assert.ok(hasAction("apply", "prepare-trusted-stage"));
    assert.ok(hasAction("advance-parent", "prepare-trusted-stage"));
    for (const id of ["think", "apply", "advance-parent"]) {
      assert.equal(
        (jobs[id]?.steps ?? []).some((s) => s.id === "engine-repo"),
        false,
        id,
      );
      const perms = (jobs[id]?.permissions ?? {}) as Record<string, string>;
      if (id !== "think") assert.equal("id-token" in perms, false, id);
    }
  });

  it("確定した 4 composite action 構成・旧 3 action 参照ゼロ・全 10 reusable 先頭のみ fetch・合計 2,660 行以下を満たす (#998)", () => {
    assert.deepEqual(
      readdirSync(join(REPO_ROOT, ".github", "actions")).sort(),
      [
        "archive-engine",
        "prepare-isolated-stage",
        "prepare-trusted-stage",
        "run-stage",
      ],
    );

    const wfDir = join(REPO_ROOT, ".github", "workflows");
    const reusableFiles = readdirSync(wfDir)
      .filter((f) => f.startsWith("reusable-") && f.endsWith(".yml"))
      .sort();
    assert.equal(reusableFiles.length, 10);

    let totalLines = 0;
    const legacyActionPath =
      /(?:\.\/\.toheros\/)?\.github\/actions\/(?:app-token|checkout-target|setup-engine)\b/;
    for (const file of reusableFiles) {
      const src = readFileSync(join(wfDir, file), "utf8");
      const nlCount = (src.match(/\n/g) ?? []).length;
      totalLines += src.endsWith("\n") ? nlCount : nlCount + 1;
      assert.doesNotMatch(src, legacyActionPath, file);

      const doc = parseWorkflowYaml(src);
      const jobEntries = Object.entries(doc.jobs ?? {});
      assert.ok(jobEntries.length >= 1, file);
      for (const [i, [jobId, job]] of jobEntries.entries()) {
        const steps = job.steps ?? [];
        const hasOidc = steps.some((s) => s.id === "engine-repo");
        const hasFetch = steps.some(
          (s) => s.name === "Checkout AI Loop Engine Modules",
        );
        // deploy-and-loop shares one YAML-anchored step list across two mutually exclusive 1-job variants
        const isFirstEntrypoint =
          i === 0 ||
          (file === "reusable-release-deploy.yml" &&
            jobId === "deploy-verify-and-loop-protected");
        assert.equal(hasOidc, isFirstEntrypoint, `${file} ${jobId} OIDC`);
        assert.equal(hasFetch, isFirstEntrypoint, `${file} ${jobId} fetch`);
        if (!isFirstEntrypoint) {
          assert.ok(
            steps.some(
              (s) => s.name === "Extract Prepared AI Loop Engine Modules",
            ),
            `${file} ${jobId} must extract engine tarball`,
          );
        }
      }
    }
    assert.ok(
      totalLines <= 2660,
      `expected 10 reusable-*.yml total <= 2660 lines, got ${totalLines}`,
    );

    const readme = readFileSync(join(REPO_ROOT, "README.md"), "utf8");
    assert.doesNotMatch(
      readme,
      /\b(?:checkout-target|setup-engine)\b|Composite Actions（app-token/,
    );
  });
});
