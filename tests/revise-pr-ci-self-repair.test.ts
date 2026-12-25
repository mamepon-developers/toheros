import "reflect-metadata";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import {
  LABEL_HUMAN_DECISION_REQUIRED,
  REVISION_SUMMARY_COMMENT_MARKER,
} from "../core/entities/constants/index.ts";
import type { PatchArtifactDto } from "../core/entities/dto/index.ts";
import {
  CI_FAILURE_PER_RUN_MAX_CHARS,
  CI_FAILURE_TOTAL_MAX_CHARS,
  CI_FAILURE_TRUNCATION_MARKER,
  GitHubHttpClient,
  type IShellExecutor,
  isToherosOwnWorkflow,
  LEGACY_TOHEROS_WORKFLOW_PATHS,
  maskCiSecrets,
  sanitizeCiFailureText,
  TOHEROS_WORKFLOW_NAMES,
  TOHEROS_WORKFLOW_PATHS,
  truncateCiFailureText,
} from "../core/entities/utility/index.ts";
import {
  CollaboratorPermissionVo,
  CommitSha,
  type IssueNumber,
  type KanbanStatus,
  type LabelName,
  type PullRequestNumber,
  RepositorySlug,
  TextVo,
} from "../core/entities/vo/index.ts";
import { getExpectedStarterFileText } from "../scripts/build-caller-templates.mjs";
import { GitHubPullRequestApi } from "../src/client/implement/GitHubPullRequestApi.ts";
import { DI_TYPES } from "../src/DITypes.ts";
import {
  buildApplyContainer,
  buildDecideContainer,
  buildThinkContainer,
  runWorkflowStage,
} from "../src/di.config.ts";
import type { IRevisionLogic } from "../src/logic/interfaces/IRevisionLogic.ts";
import type { IKanbanPresenter } from "../src/presenter/interfaces/IKanbanPresenter.ts";
import type { IClaudeRepository } from "../src/repository/interfaces/IClaudeRepository.ts";
import type { IGitPublisher } from "../src/workspace/interfaces/IGitPublisher.ts";
import type { IGitWorkspace } from "../src/workspace/interfaces/IGitWorkspace.ts";
import { parseWorkflowYaml } from "./helpers/workflow-yaml-parser.ts";

const REPO_ROOT = join(import.meta.dirname, "..");
const REPO_SLUG = "mamepon-developers/toheros";
const HEAD_SHA = "a9e31ca0a4b88f69e18d47dce08a9f2206ded577";
const NEXT_SHA = "b4f82db1b5c99e70f29e58edf19b003317efe688";

type RawCheckRunFixture = {
  readonly id?: number;
  readonly name: string;
  readonly status: string;
  readonly conclusion: string | null;
  readonly details_url?: string;
  readonly app?: { readonly id?: number; readonly slug?: string } | null;
  readonly output?: {
    readonly title?: string | null;
    readonly summary?: string | null;
    readonly text?: string | null;
    readonly annotations_count?: number;
  } | null;
};

type PipelineOptions = {
  readonly eventName: "workflow_run" | "pull_request_review";
  readonly eventPayload: Record<string, unknown>;
  readonly stagePrNumber?: string;
  readonly stageReviewId?: string;
  readonly prLabels?: readonly string[];
  readonly issueLabels?: readonly string[];
  readonly reviews?: ReadonlyArray<Record<string, unknown>>;
  readonly prComments?: ReadonlyArray<Record<string, unknown>>;
  readonly checkRuns?: readonly RawCheckRunFixture[];
  readonly actionsRuns?: Readonly<
    Record<
      string,
      {
        readonly name?: string;
        readonly path?: string;
        readonly referenced_workflows?: ReadonlyArray<{
          readonly path?: string;
        }>;
      }
    >
  >;
  readonly jobLogs?: Readonly<Record<string, string>>;
  readonly collaboratorPermissions?: Readonly<Record<string, string>>;
};

const makeWorkflowRunEvent = (
  wrOverrides: Partial<Record<string, unknown>> = {},
  topOverrides: Partial<Record<string, unknown>> = {},
): Record<string, unknown> => ({
  action: "completed",
  sender: { login: "toheros[bot]", type: "Bot" },
  repository: { id: 100, full_name: REPO_SLUG, default_branch: "develop" },
  workflow_run: {
    id: 5001,
    name: "Unit Tests",
    path: ".github/workflows/test.yml",
    event: "pull_request",
    conclusion: "failure",
    head_branch: "feature/issue-938",
    head_sha: HEAD_SHA,
    head_repository: { id: 100, full_name: REPO_SLUG, fork: false },
    repository: { id: 100, full_name: REPO_SLUG },
    actor: { login: "toheros[bot]", type: "Bot" },
    pull_requests: [
      {
        number: 950,
        head: { ref: "feature/issue-938", sha: HEAD_SHA, repo: { id: 100 } },
        base: { ref: "develop", repo: { id: 100 } },
      },
    ],
    ...wrOverrides,
  },
  ...topOverrides,
});

async function runRevisePipeline(opts: PipelineOptions) {
  const dir = mkdtempSync(join(tmpdir(), "revise-ci-938-"));
  try {
    const eventPath = join(dir, "event.json");
    const artifactDir = join(dir, "artifacts");
    const outputPath = join(dir, "github_output");
    writeFileSync(eventPath, JSON.stringify(opts.eventPayload), "utf8");
    writeFileSync(outputPath, "", "utf8");

    const prCommentsPosted: string[] = [];
    const issueCommentsPosted: string[] = [];
    const issueLabelsAdded: string[][] = [];
    const issueLabelsRemoved: string[] = [];
    const prLabelsSet: string[][] = [];
    const syncedStatuses: string[] = [];
    const pushedCommits: string[] = [];
    const claudePrompts: Array<{
      readonly prompt: string;
      readonly vars: Record<string, string>;
    }> = [];

    const currentIssueLabels = new Set(
      opts.issueLabels ?? [
        "AI",
        "impact:low",
        "severity:low",
        "status:inreview",
      ],
    );
    const currentPrLabels = [...(opts.prLabels ?? ["AI"])];
    const checkRuns = opts.checkRuns ?? [
      {
        id: 7001,
        name: "test",
        status: "completed",
        conclusion: "failure",
        details_url: `https://github.com/${REPO_SLUG}/actions/runs/5001/job/9001`,
        output: {
          title: "Unit Tests failed",
          summary: "AssertionError [ERR_ASSERTION]: expected 1 to equal 2",
          text: null,
          annotations_count: 0,
        },
      },
    ];
    const permissions = opts.collaboratorPermissions ?? {};
    const actionsRuns = opts.actionsRuns ?? {};
    const jobLogs = opts.jobLogs ?? {};

    const samplePatchText =
      "diff --git a/src/calc.ts b/src/calc.ts\n--- a/src/calc.ts\n+++ b/src/calc.ts\n@@ -1 +1 @@\n-export const v = 1;\n+export const v = 2;\n";
    const samplePatch: PatchArtifactDto = {
      baseSha: CommitSha.of(HEAD_SHA),
      patch: new TextVo(samplePatchText),
      changedFiles: [new TextVo("src/calc.ts")],
      modeChanges: [],
    };

    const configureContainer = (
      phase: "prepare" | "decide" | "think" | "apply",
      env: NodeJS.ProcessEnv,
    ) => {
      const c =
        phase === "decide"
          ? buildDecideContainer(env)
          : phase === "think"
            ? buildThinkContainer(env)
            : buildApplyContainer(env);

      c.rebind(DI_TYPES.GitHubHttpClient).toConstantValue({
        rest: async <T>(path: string, init?: RequestInit): Promise<T> => {
          const method = init?.method ?? "GET";
          if (
            path.includes("/collaborators/") &&
            path.endsWith("/permission")
          ) {
            const m = /\/collaborators\/([^/]+)\/permission$/.exec(path);
            const login = decodeURIComponent(m?.[1] ?? "");
            return {
              permission:
                permissions[login] ?? CollaboratorPermissionVo.None.getValue(),
            } as T;
          }
          if (path.startsWith(`/repos/${REPO_SLUG}/pulls?`)) {
            return [
              {
                number: 950,
                html_url: `https://github.com/${REPO_SLUG}/pull/950`,
                head: { sha: HEAD_SHA },
              },
            ] as T;
          }
          if (path === `/repos/${REPO_SLUG}/pulls/950`) {
            return {
              number: 950,
              state: "open",
              title: "feat: calc (#938)",
              body: "Refs #938",
              head: { ref: "feature/issue-938", sha: HEAD_SHA },
              base: { ref: "develop" },
              labels: currentPrLabels.map((name) => ({ name })),
              mergeable: true,
              mergeable_state: "clean",
              merged: false,
            } as T;
          }
          if (path.startsWith(`/repos/${REPO_SLUG}/pulls/950/reviews`)) {
            return (opts.reviews ?? []) as T;
          }
          if (path.startsWith(`/repos/${REPO_SLUG}/pulls/950/comments`)) {
            return [] as T;
          }
          if (
            method === "GET" &&
            path.startsWith(`/repos/${REPO_SLUG}/issues/950/comments`)
          ) {
            return (opts.prComments ?? []) as T;
          }
          if (
            method === "POST" &&
            path === `/repos/${REPO_SLUG}/issues/950/comments`
          ) {
            const body = JSON.parse(String(init?.body ?? "{}")) as {
              body?: string;
            };
            prCommentsPosted.push(body.body ?? "");
            return {} as T;
          }
          if (path === `/repos/${REPO_SLUG}/issues/938`) {
            return {
              number: 938,
              node_id: "I_938",
              state: "open",
              title: "feat: CI の失敗結果をもとに自己修正する",
              body: "## 1. 概要\nspec",
              labels: [...currentIssueLabels].map((name) => ({ name })),
            } as T;
          }
          if (
            method === "GET" &&
            path.startsWith(`/repos/${REPO_SLUG}/issues/938/comments`)
          ) {
            return [] as T;
          }
          if (
            method === "POST" &&
            path === `/repos/${REPO_SLUG}/issues/938/comments`
          ) {
            const body = JSON.parse(String(init?.body ?? "{}")) as {
              body?: string;
            };
            issueCommentsPosted.push(body.body ?? "");
            return {} as T;
          }
          if (
            method === "POST" &&
            path === `/repos/${REPO_SLUG}/issues/938/labels`
          ) {
            const parsed = JSON.parse(String(init?.body ?? "{}")) as {
              labels?: string[];
            };
            const added = parsed.labels ?? [];
            issueLabelsAdded.push(added);
            for (const l of added) currentIssueLabels.add(l);
            return {} as T;
          }
          if (
            method === "GET" &&
            path.startsWith(`/repos/${REPO_SLUG}/issues/938/labels`)
          ) {
            return [...currentIssueLabels].map((name) => ({ name })) as T;
          }
          if (
            method === "DELETE" &&
            path.startsWith(`/repos/${REPO_SLUG}/issues/938/labels/`)
          ) {
            const rawName = decodeURIComponent(
              path.slice(`/repos/${REPO_SLUG}/issues/938/labels/`.length),
            );
            issueLabelsRemoved.push(rawName);
            currentIssueLabels.delete(rawName);
            return {} as T;
          }
          if (
            method === "GET" &&
            path.startsWith(`/repos/${REPO_SLUG}/issues/950/labels`)
          ) {
            return currentPrLabels.map((name) => ({ name })) as T;
          }
          if (
            method === "PUT" &&
            path === `/repos/${REPO_SLUG}/issues/950/labels`
          ) {
            const parsed = JSON.parse(String(init?.body ?? "{}")) as {
              labels?: string[];
            };
            prLabelsSet.push(parsed.labels ?? []);
            return {} as T;
          }
          if (path.includes(`/commits/${HEAD_SHA}/check-runs`)) {
            return {
              total_count: checkRuns.length,
              check_runs: checkRuns,
            } as T;
          }
          const runMatch = /\/actions\/runs\/(\d+)$/.exec(path);
          if (runMatch?.[1]) {
            return (actionsRuns[runMatch[1]] ?? {}) as T;
          }
          const jobMatch = /\/actions\/jobs\/(\d+)$/.exec(path);
          if (jobMatch?.[1]) {
            return {
              steps: [{ name: "Run Unit Tests", conclusion: "failure" }],
            } as T;
          }
          return {} as T;
        },
        restText: async (path: string): Promise<string> => {
          const m = /\/actions\/jobs\/(\d+)\/logs$/.exec(path);
          return m?.[1] ? (jobLogs[m[1]] ?? "") : "";
        },
        graphql: async <T>() => ({}) as T,
      });

      c.rebind<IShellExecutor>(DI_TYPES.ShellExecutor).toConstantValue({
        run: () => {},
        runUntrusted: () => {},
        capture: (cmd: string) =>
          cmd.includes("git show") ? JSON.stringify({}) : "",
        setupPackageManager: () => {},
        runQualityGates: () => {},
      });

      if (c.isBound(DI_TYPES.GitWorkspace)) {
        c.rebind<IGitWorkspace>(DI_TYPES.GitWorkspace).toConstantValue({
          checkoutBranch: () => {},
          checkoutCommit: () => {},
          remoteBranchSha: () => CommitSha.of(HEAD_SHA),
          diffAgainst: () => samplePatchText,
          diffWorkingTreeAgainst: () => samplePatchText,
          changedFiles: () => ["src/calc.ts"],
          listChangedAndWorkingTreeFiles: () => ["src/calc.ts"],
          fetchBase: () => {},
          diffLastCommit: () => samplePatchText,
          changedFilesInLastCommit: () => ["src/calc.ts"],
          conflictedFiles: () => [],
          numstatAgainst: () => "1\t1\tsrc/calc.ts\n",
          hasUncommittedChanges: () => true,
          headSha: () =>
            phase === "apply" ? CommitSha.of(NEXT_SHA) : CommitSha.of(HEAD_SHA),
          exportPatch: () => samplePatch,
        });
      }

      if (c.isBound(DI_TYPES.GitPublisher)) {
        c.rebind<IGitPublisher>(DI_TYPES.GitPublisher).toConstantValue({
          applyVerified: (_p, _b, opts) => {
            pushedCommits.push(opts?.message ?? "");
            return CommitSha.of(NEXT_SHA);
          },
          push: () => {},
          rebaseOnto: () => {
            throw new Error("unexpected rebaseOnto");
          },
        });
      }

      c.rebind<IKanbanPresenter>(DI_TYPES.KanbanPresenter).toConstantValue({
        ensureLabel: async () => {},
        syncIssueLabels: async (req: {
          status?: KanbanStatus | null;
          issueNumber: IssueNumber;
        }) => {
          if (req.status) {
            syncedStatuses.push(req.status.getValue());
          }
        },
        syncVersionLabel: async (
          _r: RepositorySlug,
          _n: IssueNumber | PullRequestNumber,
        ) => {},
      } as unknown as IKanbanPresenter);

      c.rebind<IClaudeRepository>(DI_TYPES.ClaudeRepository).toConstantValue({
        extractJson: <T>(raw: string) => JSON.parse(raw) as T,
        runAgent: async (inv) => {
          claudePrompts.push({
            prompt: inv.promptFileName?.getValue() ?? "",
            vars: inv.variables?.toPlain() ?? {},
          });
        },
        runJson: async <T>(
          inv: Parameters<IClaudeRepository["runJson"]>[0],
        ) => {
          const prompt = inv.promptFileName?.getValue() ?? "";
          claudePrompts.push({
            prompt,
            vars: inv.variables?.toPlain() ?? {},
          });
          if (prompt === "revise-decider.md") {
            return {
              can_revise: true,
              should_wait: false,
              touches_protected_paths: false,
              candidate_paths: ["src/calc.ts"],
              reason: "",
            } as unknown as T;
          }
          return {
            summary: "- CI 失敗箇所（src/calc.ts）を修正しました",
            replies: [],
          } as unknown as T;
        },
      });

      return c;
    };

    const baseEnv: NodeJS.ProcessEnv = {
      GITHUB_REPOSITORY: REPO_SLUG,
      GITHUB_RUN_ID: "9999",
      GITHUB_EVENT_PATH: eventPath,
      GITHUB_OUTPUT: outputPath,
      GH_TOKEN: "ghs_test_token_value_1234567890",
      GH_APP_ID: "42",
      GH_APP_SLUG: "toheros",
      STAGE_EVENT_NAME: opts.eventName,
      STAGE_EVENT_ACTION: String(opts.eventPayload.action ?? ""),
      STAGE_PR_NUMBER: opts.stagePrNumber ?? "",
      STAGE_REVIEW_ID: opts.stageReviewId ?? "",
      STAGE_ARTIFACT_DIR: artifactDir,
    };

    const prepRes = await runWorkflowStage("revise-pr-prepare", {
      env: baseEnv,
      container: configureContainer("prepare", baseEnv),
    });
    const prepOutput = readFileSync(outputPath, "utf8");

    let decideOutput = "";
    let thinkSucceeded = false;
    let applyOutput = "";

    if (/outcome=ready\b/.test(prepOutput)) {
      writeFileSync(outputPath, "", "utf8");
      const decideRes = await runWorkflowStage("revise-pr-decide", {
        env: baseEnv,
        container: configureContainer("decide", baseEnv),
      });
      assert.equal(decideRes.success, true);
      decideOutput = readFileSync(outputPath, "utf8");

      if (/outcome=proceed\b/.test(decideOutput)) {
        const thinkRes = await runWorkflowStage("revise-pr-think", {
          env: baseEnv,
          container: configureContainer("think", baseEnv),
        });
        assert.equal(thinkRes.success, true);
        thinkSucceeded = true;
      }

      writeFileSync(outputPath, "", "utf8");
      const applyEnv: NodeJS.ProcessEnv = {
        ...baseEnv,
        STAGE_DECIDE_JOB_RESULT: "success",
        STAGE_THINK_JOB_RESULT: thinkSucceeded ? "success" : "skipped",
      };
      const applyRes = await runWorkflowStage("revise-pr-apply", {
        env: applyEnv,
        container: configureContainer("apply", applyEnv),
      });
      assert.equal(applyRes.success, true);
      applyOutput = readFileSync(outputPath, "utf8");
    } else if (/outcome=escalated_wait\b/.test(prepOutput)) {
      writeFileSync(outputPath, "", "utf8");
      const applyEnv: NodeJS.ProcessEnv = {
        ...baseEnv,
        STAGE_DECIDE_JOB_RESULT: "skipped",
        STAGE_THINK_JOB_RESULT: "skipped",
      };
      const applyRes = await runWorkflowStage("revise-pr-apply", {
        env: applyEnv,
        container: configureContainer("apply", applyEnv),
      });
      assert.equal(applyRes.success, true);
      applyOutput = readFileSync(outputPath, "utf8");
    }

    return {
      prepRes,
      prepOutput,
      decideOutput,
      thinkSucceeded,
      applyOutput,
      prCommentsPosted,
      issueCommentsPosted,
      issueLabelsAdded,
      issueLabelsRemoved,
      prLabelsSet,
      syncedStatuses,
      pushedCommits,
      claudePrompts,
    };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

describe("CI の失敗結果をもとにした自己修正 (#938)", () => {
  it("ケースA（自己修正）: AI PR の CI が失敗したとき revise-pr が起動し、失敗 Check Run の要約を入力として修正パッチを生成・適用する", async () => {
    const res = await runRevisePipeline({
      eventName: "workflow_run",
      eventPayload: makeWorkflowRunEvent({ pull_requests: [] }),
      stagePrNumber: "",
      jobLogs: {
        "9001":
          "2026-12-14T10:00:00.1234567Z \u001b[31m✖ tests/calc.test.ts (12.3ms)\u001b[0m\n2026-12-14T10:00:00.2345678Z AssertionError: expected 1 to equal 2 at src/calc.ts:1",
      },
    });

    assert.match(res.prepOutput, /outcome=ready\b/);
    assert.match(
      res.prepOutput,
      /lock-key=toheros-mamepon-developers\/toheros-issue-938/,
    );
    assert.match(res.decideOutput, /outcome=proceed\b/);
    assert.equal(res.thinkSucceeded, true);
    assert.match(res.applyOutput, /outcome=revised\b/);

    const deciderCall = res.claudePrompts.find(
      (c) => c.prompt === "revise-decider.md",
    );
    const reviserCall = res.claudePrompts.find(
      (c) => c.prompt === "pr-reviser.md",
    );
    assert.ok(deciderCall, "revise-decider.md should be invoked");
    assert.ok(reviserCall, "pr-reviser.md should be invoked");
    assert.match(
      reviserCall.vars.REVIEW_FEEDBACK_MARKDOWN ?? "",
      /失敗した CI Check Run の要約/,
    );
    assert.match(
      reviserCall.vars.REVIEW_FEEDBACK_MARKDOWN ?? "",
      /Unit Tests failed/,
    );
    assert.match(
      reviserCall.vars.REVIEW_FEEDBACK_MARKDOWN ?? "",
      /Failed step\(s\): Run Unit Tests/,
    );
    assert.match(
      reviserCall.vars.REVIEW_FEEDBACK_MARKDOWN ?? "",
      /✖ tests\/calc\.test\.ts/,
    );
    assert.equal(
      (reviserCall.vars.REVIEW_FEEDBACK_MARKDOWN ?? "").includes("\u001b["),
      false,
    );

    assert.deepEqual(res.pushedCommits, [
      "fix: address CI failure on #950 (round 1/3)",
    ]);
    assert.deepEqual(res.syncedStatuses, ["inprogress", "inreview"]);
    assert.equal(res.prCommentsPosted.length, 1);
    assert.ok(
      res.prCommentsPosted[0]?.includes(REVISION_SUMMARY_COMMENT_MARKER),
    );
    assert.ok(res.prCommentsPosted[0]?.includes("CIの指摘（Round 1/3）"));
  });

  it("ケースB（ログの扱い / 境界値・秘密情報マスク）: 境界長（上限-1 / 上限ちょうど / 上限+1）・全体上限・コードフェンス無害化・各種トークンと境界跨ぎシークレットを検証する", () => {
    // 1. 切り詰め境界値テスト（maxChars - 1, maxChars, maxChars + 1）
    const limit = 200;
    const below = "A".repeat(limit - 1);
    const exact = "B".repeat(limit);
    const over = `HEAD_MARKER_${"C".repeat(limit)}_TAIL_MARKER`;

    const rBelow = truncateCiFailureText(below, limit);
    assert.equal(rBelow.truncated, false);
    assert.equal(rBelow.text.length, limit - 1);
    assert.equal(rBelow.text, below);

    const rExact = truncateCiFailureText(exact, limit);
    assert.equal(rExact.truncated, false);
    assert.equal(rExact.text.length, limit);
    assert.equal(rExact.text, exact);

    const overByOne = "D".repeat(limit + 1);
    const rOverByOne = truncateCiFailureText(overByOne, limit);
    assert.equal(rOverByOne.truncated, true);
    assert.equal(rOverByOne.text.length, limit);
    assert.ok(rOverByOne.text.includes(CI_FAILURE_TRUNCATION_MARKER));

    const rOver = truncateCiFailureText(over, limit);
    assert.equal(rOver.truncated, true);
    assert.equal(rOver.text.length, limit);
    assert.ok(rOver.text.startsWith("HEAD_MARKER_"));
    assert.ok(rOver.text.endsWith("_TAIL_MARKER"));

    // 極小上限（マーカー長以下）でも maxChars を決して超えない
    const tiny = truncateCiFailureText("0123456789abcdef", 5);
    assert.equal(tiny.truncated, true);
    assert.equal(tiny.text.length, 5);
    assert.equal(tiny.text, "bcdef");
    assert.deepEqual(truncateCiFailureText("abc", 0), {
      text: "",
      truncated: true,
    });
    assert.deepEqual(truncateCiFailureText("", 0), {
      text: "",
      truncated: false,
    });

    // 2. 各種秘密情報パターンのマスク検証
    const rawSecrets = [
      "ghp_1234567890abcdef1234567890abcdef1234",
      "ghs_abcdefghijklmnopqrstuvwxyz0123456789",
      "github_pat_11ABCDEFG0123456789_abcdefghijklmnopqrstuvwxyz",
      "sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789",
      "sk-proj-abcdefghijklmnopqrstuvwxyz0123456789",
      "AKIAIOSFODNN7EXAMPLE",
      "npm_abcdefghijklmnopqrstuvwxyz012345",
      "xoxb-1234567890-abcdefghij",
      "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U",
      "https://x-access-token:superSecretPass123@github.com/owner/repo.git",
      "Authorization: Bearer my_ultra_secret_bearer_value_999",
      'DATABASE_PASSWORD="my_db_password_456"',
      "CUSTOM_API_TOKEN=tok_live_9876543210abcdef",
      "-----BEGIN RSA PRIVATE KEY-----\nMIIEowIBAAKCAQEA123456\n-----END RSA PRIVATE KEY-----",
    ].join("\n");

    const masked = maskCiSecrets(rawSecrets);
    for (const leaked of [
      "ghp_123456",
      "ghs_abcdef",
      "github_pat_",
      "sk-ant-",
      "sk-proj-",
      "AKIAIOSFODNN7EXAMPLE",
      "npm_abcdef",
      "xoxb-",
      "eyJhbGciOiJIUzI1NiJ9",
      "superSecretPass123",
      "my_ultra_secret_bearer_value_999",
      "my_db_password_456",
      "tok_live_9876543210abcdef",
      "MIIEowIBAAKCAQEA123456",
    ]) {
      assert.equal(
        masked.includes(leaked),
        false,
        `secret fragment "${leaked}" must be masked`,
      );
    }
    assert.ok(masked.includes("[REDACTED]"));
    assert.ok(masked.includes("[REDACTED_PRIVATE_KEY]"));
    assert.ok(masked.includes("https://x-access-token:[REDACTED]@github.com"));

    // 3. 切り詰め境界を跨ぐシークレットも、マスク先行により断片すら残らないこと
    const straddlingSecret = "ghp_BOUNDARYSECRET1234567890ABCDEF";
    const prefixLen = 50;
    const straddlingInput = `${"x".repeat(prefixLen)}${straddlingSecret}${"y".repeat(400)}`;
    const sanitizedStraddle = sanitizeCiFailureText(straddlingInput, 180);
    assert.equal(sanitizedStraddle.truncated, true);
    assert.ok(sanitizedStraddle.text.length <= 180);
    assert.equal(sanitizedStraddle.text.includes("ghp_"), false);
    assert.equal(sanitizedStraddle.text.includes("BOUNDARYSECRET"), false);

    // 4. RevisionLogic.formatCiFailureFeedback の全体サイズ上限とバッククォート無害化
    const c = buildThinkContainer({});
    const logic = c.get<IRevisionLogic>(DI_TYPES.RevisionLogic);
    const manyRuns = Array.from({ length: 8 }, (_, idx) => ({
      name: new TextVo(`job-${idx + 1}`),
      conclusion: new TextVo("failure"),
      detailsUrl: new TextVo(`https://github.com/${REPO_SLUG}/runs/${idx + 1}`),
      summary: new TextVo(
        `\`\`\`\ncode fence inside log ${idx}\n\`\`\`\nsecret=ghp_1234567890abcdef1234567890abcdef\n${"E".repeat(CI_FAILURE_PER_RUN_MAX_CHARS + 500)}`,
      ),
    }));
    const formatted = logic.formatCiFailureFeedback(manyRuns, "ja");
    assert.ok(formatted.length <= CI_FAILURE_TOTAL_MAX_CHARS);
    assert.equal(formatted.includes("ghp_1234567890"), false);
    assert.ok(formatted.includes("````text"));
  });

  it("ケースC（上限）: レビュー指摘と CI 修正の往復合計が上限（3 回）に達していた場合、4 回目の失敗で Wait に遷移し human-decision-required を付与する", async () => {
    const priorSummaryComments = [1, 2, 3].map((round) => ({
      body: `${REVISION_SUMMARY_COMMENT_MARKER}\n🔧 Round ${round}/3`,
      created_at: `2026-12-14T0${round}:00:00Z`,
      user: { login: "toheros[bot]", type: "Bot" },
      performed_via_github_app: { id: 42, slug: "toheros" },
    }));
    const onePriorHumanReview = [
      {
        id: 501,
        state: "CHANGES_REQUESTED",
        body: "null チェックを追加してください",
        submitted_at: "2026-12-14T01:00:00Z",
        author_association: "MEMBER",
        user: { login: "mamepone", type: "User" },
      },
    ];

    const res = await runRevisePipeline({
      eventName: "workflow_run",
      eventPayload: makeWorkflowRunEvent(),
      reviews: onePriorHumanReview,
      prComments: priorSummaryComments,
    });

    assert.match(res.prepOutput, /outcome=escalated_wait\b/);
    assert.equal(res.thinkSucceeded, false);
    assert.equal(res.claudePrompts.length, 0);
    assert.match(res.applyOutput, /outcome=escalated_wait\b/);
    assert.deepEqual(res.pushedCommits, []);
    assert.deepEqual(res.syncedStatuses, ["wait"]);
    assert.ok(
      res.issueLabelsAdded.flat().includes(LABEL_HUMAN_DECISION_REQUIRED),
      "human-decision-required label must be attached",
    );
    assert.ok(res.issueLabelsRemoved.includes("AI"));
    assert.equal(res.issueCommentsPosted.length, 1);
    assert.match(res.issueCommentsPosted[0] ?? "", /上限（3回）を超過/);

    // 既に status:wait / human-decision-required になった後の後続 CI 失敗は skipped で二重コメントしない
    const afterWait = await runRevisePipeline({
      eventName: "workflow_run",
      eventPayload: makeWorkflowRunEvent(),
      issueLabels: [
        "status:wait",
        LABEL_HUMAN_DECISION_REQUIRED,
        "impact:low",
        "severity:low",
      ],
      prLabels: ["AI", "auto-release:blocked"],
      reviews: onePriorHumanReview,
      prComments: priorSummaryComments,
    });
    assert.match(afterWait.prepOutput, /outcome=skipped\b/);
    assert.equal(afterWait.issueCommentsPosted.length, 0);
  });

  it("ケースD（自分の実行 & 信頼境界）: Toheros 自身のワークフロー失敗・Toheros Check Run・fork/未信頼ユーザーのイベントは修正対象にしない", async () => {
    // 1. Toheros 全ワークフロー名・パス・reusable 参照の判定
    for (const wfName of TOHEROS_WORKFLOW_NAMES) {
      assert.equal(isToherosOwnWorkflow({ name: wfName }), true, wfName);
    }
    for (const wfPath of [
      ...TOHEROS_WORKFLOW_PATHS,
      ".github/workflows/issue-decompose-group.yml",
      ...LEGACY_TOHEROS_WORKFLOW_PATHS,
    ]) {
      assert.equal(isToherosOwnWorkflow({ path: wfPath }), true, wfPath);
    }
    assert.equal(
      isToherosOwnWorkflow({
        name: "Custom Caller Gate",
        path: ".github/workflows/custom.yml",
        referencedWorkflowPaths: [
          "mamepon-developers/toheros/.github/workflows/reusable-review-gate.yml@82b686de",
        ],
      }),
      true,
    );
    assert.equal(
      isToherosOwnWorkflow({
        name: "Unit Tests",
        path: ".github/workflows/test.yml",
      }),
      false,
    );

    // 2. Toheros 自身の workflow_run（pr-review.yml / pr-revise.yml 等）が失敗しても prepare が outcome=skipped で終了する
    const ownWfRun = await runRevisePipeline({
      eventName: "workflow_run",
      eventPayload: makeWorkflowRunEvent({
        name: "AI Review Gate (InReview / Wait)",
        path: ".github/workflows/pr-review.yml",
      }),
    });
    assert.match(ownWfRun.prepOutput, /outcome=skipped\b/);
    assert.equal(ownWfRun.claudePrompts.length, 0);
    assert.deepEqual(ownWfRun.pushedCommits, []);

    // 3. PR 上の失敗 Check Run がすべて Toheros 自身のもの（toheros/gate2・call-review-gate・自実行 RUN_ID・自 App・reusable 参照 run）なら除外されて skipped
    const onlyOwnCheckRuns = await runRevisePipeline({
      eventName: "workflow_run",
      eventPayload: makeWorkflowRunEvent(),
      checkRuns: [
        {
          id: 1,
          name: "toheros/gate2",
          status: "completed",
          conclusion: "failure",
        },
        {
          id: 2,
          name: "call-review-gate / Evaluate Gate (Think)",
          status: "completed",
          conclusion: "failure",
          details_url: `https://github.com/${REPO_SLUG}/actions/runs/7777/job/1`,
        },
        {
          id: 3,
          name: "Prepare",
          status: "completed",
          conclusion: "failure",
          details_url: `https://github.com/${REPO_SLUG}/actions/runs/9999/job/2`,
        },
        {
          id: 4,
          name: "custom-gate",
          status: "completed",
          conclusion: "failure",
          app: { id: 42, slug: "toheros" },
        },
        {
          id: 5,
          name: "renamed-gate-job",
          status: "completed",
          conclusion: "failure",
          details_url: `https://github.com/${REPO_SLUG}/actions/runs/8888/job/3`,
        },
      ],
      actionsRuns: {
        "8888": {
          name: "Custom Wrapper",
          path: ".github/workflows/custom-gate.yml",
          referenced_workflows: [
            {
              path: "mamepon-developers/toheros/.github/workflows/reusable-auto-merge-gate3.yml@82b686de",
            },
          ],
        },
      },
    });
    assert.match(onlyOwnCheckRuns.prepOutput, /outcome=skipped\b/);
    assert.equal(onlyOwnCheckRuns.claudePrompts.length, 0);

    // 4. fork または write 未満の未信頼アクターによる workflow_run は skipped_untrusted で拒否
    const untrustedRun = await runRevisePipeline({
      eventName: "workflow_run",
      eventPayload: makeWorkflowRunEvent(
        { actor: { login: "outsider", type: "User" } },
        { sender: { login: "outsider", type: "User" } },
      ),
      collaboratorPermissions: { outsider: "read" },
    });
    assert.match(untrustedRun.prepOutput, /outcome=skipped_untrusted\b/);
    assert.equal(untrustedRun.claudePrompts.length, 0);
  });

  it("GitHubHttpClient.restText と GitHubPullRequestApi.listFailedCheckRuns が 302 リダイレクト先へ Authorization ヘッダを送らずログを取得・マスクする", async () => {
    const seenRequests: Array<{
      readonly url: string;
      readonly auth: string | null;
    }> = [];
    const client = new GitHubHttpClient("ghs_secret_client_token_1234567890", {
      maxRetries: 0,
      fetchFn: (async (url: string | URL | Request, init?: RequestInit) => {
        const u = String(url);
        const headers = new Headers(init?.headers);
        seenRequests.push({ url: u, auth: headers.get("authorization") });
        if (
          u.endsWith(
            "/commits/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/check-runs?per_page=100",
          )
        ) {
          return new Response(
            JSON.stringify({
              check_runs: [
                {
                  id: 301,
                  name: "lint",
                  status: "completed",
                  conclusion: "failure",
                  details_url: `https://github.com/${REPO_SLUG}/actions/runs/500/job/601`,
                  output: { title: null, summary: null, annotations_count: 1 },
                },
              ],
            }),
            { status: 200 },
          );
        }
        if (u.includes("/check-runs/301/annotations")) {
          return new Response(
            JSON.stringify([
              {
                path: "src/index.ts",
                start_line: 12,
                title: "lint",
                message: "Unexpected var",
              },
            ]),
            { status: 200 },
          );
        }
        if (u.endsWith("/actions/jobs/601")) {
          return new Response(
            JSON.stringify({
              steps: [{ name: "Run Biome Check", conclusion: "failure" }],
            }),
            { status: 200 },
          );
        }
        if (u.endsWith("/actions/jobs/601/logs")) {
          return new Response("", {
            status: 302,
            headers: {
              Location:
                "https://pipelines.actions.githubusercontent.com/blob-sas-log",
            },
          });
        }
        if (
          u === "https://pipelines.actions.githubusercontent.com/blob-sas-log"
        ) {
          return new Response(
            "Error withGH_TOKEN=ghp_1234567890abcdef1234567890abcdef in lint",
            { status: 200 },
          );
        }
        return new Response("{}", { status: 200 });
      }) as typeof fetch,
    });

    const api = new GitHubPullRequestApi(client, {});
    const failed = await api.listFailedCheckRuns(
      new RepositorySlug(REPO_SLUG),
      { getValue: () => 950 } as PullRequestNumber,
      CommitSha.of("a".repeat(40)),
    );
    assert.equal(failed.length, 1);
    assert.equal(failed[0]?.name.getValue(), "lint");
    assert.match(failed[0]?.summary.getValue() ?? "", /src\/index\.ts:12/);
    assert.match(
      failed[0]?.summary.getValue() ?? "",
      /Failed step\(s\): Run Biome Check/,
    );
    assert.equal(
      failed[0]?.summary.getValue().includes("ghp_1234567890"),
      false,
    );

    const blobReq = seenRequests.find((r) =>
      r.url.startsWith("https://pipelines.actions.githubusercontent.com/"),
    );
    assert.ok(blobReq);
    assert.equal(
      blobReq.auth,
      null,
      "GitHub Authorization token must never be forwarded to blob storage redirect URL",
    );
  });

  it("pr-revise.yml と templates/caller-repo/child/.github/workflows/pr-revise.yml が一致し、失敗 workflow_run と Toheros ワークフロー除外を備える", () => {
    const selfYaml = readFileSync(
      join(REPO_ROOT, ".github", "workflows", "pr-revise.yml"),
      "utf8",
    );
    const starterYaml = readFileSync(
      join(
        REPO_ROOT,
        "templates",
        "caller-repo",
        "child",
        ".github",
        "workflows",
        "pr-revise.yml",
      ),
      "utf8",
    );
    assert.equal(
      selfYaml,
      getExpectedStarterFileText("toheros", ".github/workflows/pr-revise.yml"),
    );
    assert.equal(
      starterYaml,
      getExpectedStarterFileText("child", ".github/workflows/pr-revise.yml"),
    );
    const parsed = parseWorkflowYaml(selfYaml);
    const wr = parsed.on?.workflow_run as
      | { workflows?: string[]; types?: string[] }
      | undefined;
    assert.deepEqual(wr?.workflows, ["*"]);
    assert.deepEqual(wr?.types, ["completed"]);
    const jobIf = parsed.jobs?.["call-revise-pr"]?.if ?? "";
    assert.match(jobIf, /github\.event\.workflow_run\.conclusion/);
    assert.match(
      jobIf,
      /github\.event\.workflow_run\.name != github\.workflow/,
    );
    assert.match(
      jobIf,
      /github\.event\.workflow_run\.head_repository\.full_name == github\.repository/,
    );
    for (const ownPath of TOHEROS_WORKFLOW_PATHS) {
      assert.ok(
        jobIf.includes(ownPath),
        `pr-revise.yml if: should exclude ${ownPath}`,
      );
    }
  });
});
