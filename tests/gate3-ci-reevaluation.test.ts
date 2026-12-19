import "reflect-metadata";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import type { AutoMergeGate3ResultDto } from "../core/entities/dto/index.ts";
import { ShellExecutor } from "../core/entities/utility/index.ts";
import {
  CollaboratorPermissionVo,
  HeadCiStateVo,
  type IssueNumber,
  type RepositorySlug,
} from "../core/entities/vo/index.ts";
import { DI_TYPES } from "../src/DITypes.ts";
import { createContainer } from "../src/di.config.ts";
import type { IIssuePresenter } from "../src/presenter/interfaces/IIssuePresenter.ts";
import type { IKanbanPresenter } from "../src/presenter/interfaces/IKanbanPresenter.ts";
import type { IWorkflowRouter } from "../src/router/interfaces/IWorkflowRouter.ts";
import { parseWorkflowYaml } from "./helpers/workflow-yaml-parser.ts";

const REPO_ROOT = join(import.meta.dirname, "..");
const REPO_SLUG = "mamepon-developers/toheros";
const HEAD_SHA = "a9e31ca0a4b88f69e18d47dce08a9f2206ded577";

type CheckRunRow = {
  readonly status: string;
  readonly conclusion: string | null;
  readonly details_url: string;
};

type HarnessOptions = {
  readonly eventName: "pull_request" | "workflow_run";
  readonly eventPayload: Record<string, unknown>;
  readonly stagePrNumber?: string;
  readonly prState?: "open" | "closed";
  readonly prLabels?: readonly string[];
  readonly checkRuns?: readonly CheckRunRow[];
  readonly collaboratorPermissions?: Readonly<Record<string, string>>;
};

const withEventFile = async <T>(
  payload: Record<string, unknown>,
  fn: (eventPath: string) => Promise<T>,
): Promise<T> => {
  const dir = mkdtempSync(join(tmpdir(), "gate3-ci-937-"));
  const eventPath = join(dir, "event.json");
  writeFileSync(eventPath, JSON.stringify(payload), "utf8");
  try {
    return await fn(eventPath);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
};

const runHarness = async (opts: HarnessOptions) =>
  withEventFile(opts.eventPayload, async (eventPath) => {
    const dir = mkdtempSync(join(tmpdir(), "gate3-out-937-"));
    const outputPath = join(dir, "github_output");
    writeFileSync(outputPath, "", "utf8");
    try {
      const mergedPrs: number[] = [],
        prComments: string[] = [],
        closedIssues: number[] = [],
        prState = opts.prState ?? "open",
        prLabels = opts.prLabels ?? ["AI", "auto-release:eligible"],
        checkRuns = opts.checkRuns ?? [
          {
            status: "completed",
            conclusion: "success",
            details_url: `https://github.com/${REPO_SLUG}/actions/runs/1001/job/1`,
          },
        ],
        permissions = opts.collaboratorPermissions ?? {};

      const buildStageContainer = (targetStage?: string) => {
        const container = createContainer({
          GITHUB_REPOSITORY: REPO_SLUG,
          GITHUB_RUN_ID: "9999",
          GITHUB_EVENT_PATH: eventPath,
          GITHUB_OUTPUT: outputPath,
          STAGE_EVENT_NAME: opts.eventName,
          STAGE_EVENT_ACTION: String(opts.eventPayload.action ?? ""),
          ...(opts.stagePrNumber !== undefined
            ? { STAGE_PR_NUMBER: opts.stagePrNumber }
            : {}),
          ...(targetStage ? { STAGE_TARGET_STAGE: targetStage } : {}),
        });

        container.rebind(DI_TYPES.GitHubHttpClient).toConstantValue({
          rest: async <T>(path: string, init?: RequestInit) => {
            if (init?.method === "PUT" && path.endsWith("/pulls/754/merge")) {
              mergedPrs.push(754);
              return { merged: true } as T;
            }
            if (
              init?.method === "POST" &&
              path.endsWith("/issues/754/comments")
            ) {
              const parsed = JSON.parse(String(init.body ?? "{}")) as {
                body?: string;
              };
              prComments.push(parsed.body ?? "");
              return {} as T;
            }
            if (
              path.includes("/collaborators/") &&
              path.endsWith("/permission")
            ) {
              const m = /\/collaborators\/([^/]+)\/permission$/.exec(path);
              const login = decodeURIComponent(m?.[1] ?? "");
              return {
                permission:
                  permissions[login] ??
                  CollaboratorPermissionVo.None.getValue(),
              } as T;
            }
            if (path.startsWith(`/repos/${REPO_SLUG}/pulls?`)) {
              return prState === "open"
                ? ([
                    {
                      number: 754,
                      html_url: `https://github.com/${REPO_SLUG}/pull/754`,
                      head: { sha: HEAD_SHA },
                    },
                  ] as T)
                : ([] as T);
            }
            if (path === `/repos/${REPO_SLUG}/pulls/754`) {
              return {
                number: 754,
                state: prState,
                title: "feat: fix (#753)",
                body: "Refs #753",
                head: { ref: "feature/issue-753", sha: HEAD_SHA },
                base: { ref: "feature/tag-2.8.0" },
                labels: prLabels.map((name) => ({ name })),
                mergeable: prState === "open" ? true : null,
                mergeable_state: prState === "open" ? "clean" : "unknown",
                merged: prState === "closed",
              } as T;
            }
            if (path.startsWith(`/repos/${REPO_SLUG}/pulls/754/files`)) {
              return [
                { filename: "src/foo.ts", additions: 8, deletions: 2 },
              ] as T;
            }
            if (path === `/repos/${REPO_SLUG}/issues/753`) {
              return {
                number: 753,
                node_id: "I_753",
                state: "open",
                title: "child issue",
                body: "spec",
                labels: [
                  { name: "AI" },
                  { name: "impact:low" },
                  { name: "severity:low" },
                  { name: "status:inreview" },
                ],
              } as T;
            }
            if (path.includes("/check-runs")) {
              return {
                total_count: checkRuns.length,
                check_runs: checkRuns,
              } as T;
            }
            if (path.endsWith("/status")) {
              return { state: "pending", total_count: 0 } as T;
            }
            if (path === `/repos/${REPO_SLUG}`) {
              return { default_branch: "develop" } as T;
            }
            return {} as T;
          },
          graphql: async <T>() =>
            ({
              repository: {
                pullRequest: {
                  reviewThreads: {
                    nodes: [],
                    pageInfo: { hasNextPage: false, endCursor: null },
                  },
                },
              },
            }) as T,
        });

        container
          .rebind<IKanbanPresenter>(DI_TYPES.KanbanPresenter)
          .toConstantValue({
            syncIssueLabels: async () => {},
          } as unknown as IKanbanPresenter);
        container
          .rebind<IIssuePresenter>(DI_TYPES.IssuePresenter)
          .toConstantValue({
            postComment: async () => {},
            postWaitComment: async () => {},
            closeIssue: async (_r: RepositorySlug, n: IssueNumber) => {
              closedIssues.push(n.getValue());
            },
          } as unknown as IIssuePresenter);
        container.rebind(DI_TYPES.ShellExecutor).toConstantValue(
          new ShellExecutor({
            runFn: () => {},
            captureFn: (cmd) =>
              cmd.includes("git show")
                ? JSON.stringify({ guardrails: { gate3: { enabled: true } } })
                : "",
          }),
        );
        return container;
      };

      const lockContainer = buildStageContainer("auto-merge-gate3");
      const lockRes = await lockContainer
        .get<IWorkflowRouter>(DI_TYPES.WorkflowRouter)
        .run("resolve-lock");
      const lockOutputs = readFileSync(outputPath, "utf8");

      writeFileSync(outputPath, "", "utf8");
      const gateContainer = buildStageContainer();
      const gateRes = (await gateContainer
        .get<IWorkflowRouter>(DI_TYPES.WorkflowRouter)
        .run("auto-merge-gate3")) as {
        success: boolean;
        data?: AutoMergeGate3ResultDto & { outcome?: unknown };
      };
      const gateOutputs = readFileSync(outputPath, "utf8");

      return {
        lockRes,
        lockOutputs,
        gateRes,
        gateOutputs,
        mergedPrs,
        prComments,
        closedIssues,
      };
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

const makeLabeledPayload = () => ({
  action: "labeled",
  label: { name: "auto-release:eligible" },
  sender: { login: "toheros[bot]", type: "Bot" },
  repository: { id: 100, full_name: REPO_SLUG, default_branch: "develop" },
  pull_request: {
    number: 754,
    state: "open",
    title: "feat: fix (#753)",
    body: "Refs #753",
    mergeable: true,
    mergeable_state: "clean",
    head: { ref: "feature/issue-753", sha: HEAD_SHA },
    base: { ref: "feature/tag-2.8.0" },
    labels: [{ name: "AI" }, { name: "auto-release:eligible" }],
  },
});

const makeWorkflowRunPayload = (
  overrides: Partial<Record<string, unknown>> = {},
  wrOverrides: Partial<Record<string, unknown>> = {},
) => ({
  action: "completed",
  sender: { login: "toheros[bot]", type: "Bot" },
  repository: { id: 100, full_name: REPO_SLUG, default_branch: "develop" },
  workflow_run: {
    id: 5001,
    name: "Test",
    event: "pull_request",
    conclusion: "success",
    head_branch: "feature/issue-753",
    head_sha: HEAD_SHA,
    head_repository: { id: 100, full_name: REPO_SLUG, fork: false },
    repository: { id: 100, full_name: REPO_SLUG },
    actor: { login: "toheros[bot]", type: "Bot" },
    pull_requests: [
      {
        number: 754,
        head: { ref: "feature/issue-753", sha: HEAD_SHA, repo: { id: 100 } },
        base: { ref: "feature/tag-2.8.0", repo: { id: 100 } },
      },
    ],
    ...wrOverrides,
  },
  ...overrides,
});

describe("Gate 3 CI 完了時再評価 (#937)", () => {
  it("ケースA（再評価）: labeled 時点で CI が pending なら見送りコメントなしで保留し、CI 完了（workflow_run.completed）時に再評価して自動マージする", async () => {
    assert.equal(HeadCiStateVo.Pending.getValue(), "pending");

    // 1. labeled 時点: CI が in_progress（pending）→ マージせず、PR コメントも投稿しない
    const step1 = await runHarness({
      eventName: "pull_request",
      eventPayload: makeLabeledPayload(),
      stagePrNumber: "754",
      checkRuns: [
        {
          status: "in_progress",
          conclusion: null,
          details_url: `https://github.com/${REPO_SLUG}/actions/runs/1001/job/1`,
        },
      ],
    });
    assert.equal(step1.gateRes.success, true);
    assert.equal(step1.gateRes.data?.outcome?.toString(), "held");
    assert.equal(step1.gateRes.data?.reasonCode.getValue(), "ci_not_success");
    assert.deepEqual(step1.mergedPrs, []);
    assert.deepEqual(step1.prComments, []);

    // 2. workflow_run.completed 時点（STAGE_PR_NUMBER 空でもイベント / head_branch から PR #754 を特定）: CI 全件 success → 自動マージ
    const step2 = await runHarness({
      eventName: "workflow_run",
      eventPayload: makeWorkflowRunPayload({}, { pull_requests: [] }),
      stagePrNumber: "",
      checkRuns: [
        {
          status: "completed",
          conclusion: "success",
          details_url: `https://github.com/${REPO_SLUG}/actions/runs/1001/job/1`,
        },
        {
          status: "in_progress",
          conclusion: null,
          details_url: `https://github.com/${REPO_SLUG}/actions/runs/9999/job/2`,
        },
      ],
    });
    assert.equal(step2.lockRes.success, true);
    assert.match(
      step2.lockOutputs,
      /lock-key=toheros-mamepon-developers\/toheros-issue-753/,
    );
    assert.doesNotMatch(step2.lockOutputs, /outcome=skipped_/);
    assert.equal(step2.gateRes.success, true);
    assert.equal(step2.gateRes.data?.outcome?.toString(), "merged");
    assert.deepEqual(step2.mergedPrs, [754]);
    assert.equal(step2.prComments.length, 1);
  });

  it("ケースB（信頼できないイベント）: fork からの PR・権限のない実行者・Gate 3 自身の workflow_run は TrustPolicy に従い skipped_untrusted で処理しない", async () => {
    // 1. fork からの PR（head_repository が別リポジトリ / fork=true）
    const forkRun = await runHarness({
      eventName: "workflow_run",
      eventPayload: makeWorkflowRunPayload(
        {},
        {
          head_repository: {
            id: 999,
            full_name: "attacker/toheros",
            fork: true,
          },
          pull_requests: [],
        },
      ),
      stagePrNumber: "",
    });
    assert.match(forkRun.lockOutputs, /outcome=skipped_untrusted/);
    assert.match(forkRun.gateOutputs, /outcome=skipped_untrusted/);
    assert.deepEqual(forkRun.mergedPrs, []);
    assert.deepEqual(forkRun.prComments, []);

    // 2. write 未満（read / none）の実行者による workflow_run
    const untrustedActorRun = await runHarness({
      eventName: "workflow_run",
      eventPayload: makeWorkflowRunPayload(
        { sender: { login: "outsider", type: "User" } },
        { actor: { login: "outsider", type: "User" } },
      ),
      collaboratorPermissions: { outsider: "read" },
    });
    assert.match(untrustedActorRun.lockOutputs, /outcome=skipped_untrusted/);
    assert.match(untrustedActorRun.gateOutputs, /outcome=skipped_untrusted/);
    assert.deepEqual(untrustedActorRun.mergedPrs, []);

    // 3. Gate 3 Auto Merge 自身の完了イベント（自己再帰防止）
    const selfWorkflowRun = await runHarness({
      eventName: "workflow_run",
      eventPayload: makeWorkflowRunPayload({}, { name: "Gate 3 Auto Merge" }),
    });
    assert.match(selfWorkflowRun.lockOutputs, /outcome=skipped_untrusted/);
    assert.match(selfWorkflowRun.gateOutputs, /outcome=skipped_untrusted/);
    assert.deepEqual(selfWorkflowRun.mergedPrs, []);
  });

  it("ケースC（二重の評価）: labeled と workflow_run.completed が同一ロックキーで排他され、先行マージ後の後続実行は二重マージもコメントも行わない", async () => {
    const labeledRun = await runHarness({
      eventName: "pull_request",
      eventPayload: makeLabeledPayload(),
      stagePrNumber: "754",
    });
    const ciCompletedAfterMerge = await runHarness({
      eventName: "workflow_run",
      eventPayload: makeWorkflowRunPayload(),
      stagePrNumber: "754",
      prState: "closed",
    });

    // 両トリガーが完全に同一の Issue 単位ロックキーを生成することを確認
    const lockLine = "lock-key=toheros-mamepon-developers/toheros-issue-753";
    assert.ok(labeledRun.lockOutputs.includes(lockLine));
    assert.deepEqual(labeledRun.mergedPrs, [754]);

    // 先行ジョブで既に closed/merged になった後は resolve-lock が skipped_unmatched、
    // 万一ほぼ同時にロック待ちに入った AutoMergeGate3Handler も Skipped で二重マージ・コメントを行わない
    assert.match(
      ciCompletedAfterMerge.lockOutputs,
      /outcome=skipped_unmatched/,
    );
    assert.equal(
      ciCompletedAfterMerge.gateRes.data?.outcome?.toString(),
      "skipped",
    );
    assert.deepEqual(ciCompletedAfterMerge.mergedPrs, []);
    assert.deepEqual(ciCompletedAfterMerge.prComments, []);
  });

  it("ケースD（CI の失敗）: CI が failure で完了した場合はマージせず、理由を PR にコメントする", async () => {
    const failedRun = await runHarness({
      eventName: "workflow_run",
      eventPayload: makeWorkflowRunPayload({}, { conclusion: "failure" }),
      checkRuns: [
        {
          status: "completed",
          conclusion: "failure",
          details_url: `https://github.com/${REPO_SLUG}/actions/runs/1001/job/1`,
        },
      ],
    });
    assert.equal(failedRun.gateRes.success, true);
    assert.equal(failedRun.gateRes.data?.outcome?.toString(), "held");
    assert.equal(
      failedRun.gateRes.data?.reasonCode.getValue(),
      "ci_not_success",
    );
    assert.deepEqual(failedRun.mergedPrs, []);
    assert.equal(failedRun.prComments.length, 1);
    assert.ok(
      failedRun.prComments[0]?.includes("CI が成功していません"),
      `unexpected comment: ${failedRun.prComments[0]}`,
    );
  });

  it("auto-release:eligible 未付与の PR で先行完了した workflow_run は skipped_unmatched となり不要な見送りコメントを投稿しない", async () => {
    const preEligibleRun = await runHarness({
      eventName: "workflow_run",
      eventPayload: makeWorkflowRunPayload(),
      prLabels: ["AI"],
    });
    assert.match(preEligibleRun.lockOutputs, /outcome=skipped_unmatched/);
    assert.equal(preEligibleRun.gateRes.data?.outcome?.toString(), "skipped");
    assert.deepEqual(preEligibleRun.mergedPrs, []);
    assert.deepEqual(preEligibleRun.prComments, []);
  });

  it("auto-merge-gate3.yml が workflow_run: completed・自己除外・同一リポジトリフィルタを備える", () => {
    const caller = readFileSync(
      join(REPO_ROOT, ".github", "workflows", "auto-merge-gate3.yml"),
      "utf8",
    );
    const starter = readFileSync(
      join(
        REPO_ROOT,
        "templates",
        "caller-repo",
        "child",
        ".github",
        "workflows",
        "auto-merge-gate3.yml",
      ),
      "utf8",
    );
    assert.equal(caller, starter);
    const parsed = parseWorkflowYaml(caller);
    const wr = parsed.on?.workflow_run as
      | { workflows?: string[]; types?: string[] }
      | undefined;
    assert.deepEqual(wr?.workflows, ["*"]);
    assert.deepEqual(wr?.types, ["completed"]);
    const jobIf = parsed.jobs?.["call-auto-merge-gate3"]?.if ?? "";
    assert.match(
      jobIf,
      /github\.event\.workflow_run\.name != github\.workflow/,
    );
    assert.match(
      jobIf,
      /github\.event\.workflow_run\.head_repository\.full_name == github\.repository/,
    );
  });
});
