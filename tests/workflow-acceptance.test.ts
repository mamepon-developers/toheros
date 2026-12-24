import "reflect-metadata";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { ClientEventPayloadDto } from "../core/entities/dto/index.ts";
import { ShellExecutor } from "../core/entities/utility/index.ts";
import * as vo from "../core/entities/vo/index.ts";
import type { IClientIssueApi } from "../src/client/interfaces/IClientIssueApi.ts";
import type { IClientPullRequestApi } from "../src/client/interfaces/IClientPullRequestApi.ts";
import type { IClientRunContext } from "../src/client/interfaces/IClientRunContext.ts";
import { DI_TYPES } from "../src/DITypes.ts";
import { createContainer } from "../src/di.config.ts";
import type { IWorkflowContextLoader } from "../src/router/interfaces/IWorkflowContextLoader.ts";
import { createMockClientRunContext } from "./helpers/mocks.ts";

const REPO = new vo.RepositorySlug("o/r");
const DEV = new vo.BranchName("develop");

const issueEvent = (
  n: number,
  labels: string[],
  sender: string | null = "dev",
): ClientEventPayloadDto => ({
  action: vo.EventActionVo.Labeled,
  label: null,
  sender: sender
    ? vo.ClientActorVo.fromPlain({ login: sender, type: "User" })
    : null,
  issue: {
    issueNumber: new vo.IssueNumber(n),
    id: null,
    nodeId: null,
    title: null,
    body: null,
    state: null,
    isPullRequest: new vo.FlagVo(false),
    hasParent: null,
    subIssueCount: null,
    authorAssociation: null,
    user: null,
    labels: labels.map((l) => new vo.LabelName(l)),
  },
  pullRequest: null,
  defaultBranch: null,
  headCommitMessage: null,
  review: null,
});

const prEvent = (n: number): ClientEventPayloadDto => ({
  ...issueEvent(1, []),
  issue: null,
  pullRequest: {
    pullRequestNumber: new vo.PullRequestNumber(n),
    state: null,
    title: null,
    body: null,
    mergeable: null,
    mergeableState: null,
    headBranch: null,
    baseBranch: null,
    labels: [],
  },
});

function build(opts: {
  ev: ClientEventPayloadDto;
  head?: string;
  body?: string;
  config?: unknown;
  permission?: string;
}) {
  const c = createContainer({});
  const calls: string[] = [];
  c.rebind<IClientRunContext>(DI_TYPES.ClientRunContext).toConstantValue(
    createMockClientRunContext({
      repository: () => REPO,
      runUrl: () => new vo.TextVo("https://e.test/runs/1"),
      outputFilePath: () => null,
      readEventPayload: () => opts.ev,
      resolveDefaultBranch: async () => DEV,
    }),
  );
  c.rebind<IClientPullRequestApi>(
    DI_TYPES.ClientPullRequestApi,
  ).toConstantValue({
    get: async (_r: unknown, n: vo.PullRequestNumber) => ({
      pullRequestNumber: n,
      state: vo.ItemStateVo.Open,
      title: new vo.TextVo("PR"),
      body: new vo.BodyVo(opts.body ?? ""),
      headBranch: new vo.BranchName(opts.head ?? "feature/x"),
      baseBranch: DEV,
      labels: [],
      mergeable: null,
      mergeableState: null,
    }),
  } as unknown as IClientPullRequestApi);
  c.rebind<IClientIssueApi>(DI_TYPES.ClientIssueApi).toConstantValue({
    getIssue: async (_r: unknown, n: vo.IssueNumber) => ({
      issueNumber: n,
      nodeId: new vo.TextVo("n"),
      title: new vo.TextVo("t"),
      body: new vo.BodyVo(""),
      state: vo.ItemStateVo.Open,
      labels: [new vo.LabelName("status:ready")],
    }),
    getCollaboratorPermission: async () =>
      vo.CollaboratorPermissionVo.from(opts.permission ?? "write"),
    createComment: async () => {
      calls.push("write");
    },
    addLabels: async () => {
      calls.push("write");
    },
  } as unknown as IClientIssueApi);
  c.rebind(DI_TYPES.ShellExecutor).toConstantValue(
    new ShellExecutor({
      runFn: () => {
        calls.push("run");
      },
      captureFn: () => {
        if (opts.config === undefined) throw new Error("no config");
        return JSON.stringify(opts.config);
      },
    }),
  );
  return {
    loader: c.get<IWorkflowContextLoader>(DI_TYPES.WorkflowContextLoader),
    calls,
  };
}

const accept = (
  loader: IWorkflowContextLoader,
  stage = "spec-writer",
  event = "issues.labeled",
) =>
  loader.resolveAcceptance({
    stage,
    event: new vo.TransitionEventVo(event as vo.TransitionEventValue),
  });

describe("WorkflowContextLoader.resolveAcceptance (#727)", () => {
  it("Issue 起点は issue キーを返し、Backlog なら accepted", async () => {
    const { loader } = build({ ev: issueEvent(7, ["status:backlog", "AI"]) });
    const r = await accept(loader);
    assert.equal(r.lockKey.getValue(), "toheros-o/r-issue-7");
    assert.equal(r.outcome.getValue(), "accepted");
  });

  it("PR 本文の関連 Issue から同じ issue キーを解決する", async () => {
    const { loader } = build({
      ev: prEvent(42),
      body: "Closes #9",
      head: "x",
    });
    const r = await accept(loader, "review-gate", "pull_request.opened");
    assert.equal(r.lockKey.getValue(), "toheros-o/r-issue-9");
  });

  it("PR→Issue 解決は既定のブランチ命名（ai/issue-N）でも動作する", async () => {
    const { loader } = build({ ev: prEvent(42), head: "ai/issue-11" });
    const r = await accept(loader, "review-gate", "pull_request.opened");
    assert.equal(r.lockKey.getValue(), "toheros-o/r-issue-11");
  });

  it("branches.* のカスタム命名（単体 / 子 Issue / projectBase）でも PR→Issue を解決する", async () => {
    const config = {
      branches: {
        projectBase: "proj/{{ISSUE_NUMBER}}-base",
        issue: "work/{{ISSUE_NUMBER}}",
        childIssue: "child.{{ISSUE_NUMBER}}",
      },
    };
    for (const [head, n] of [
      ["work/21", 21],
      ["child.22", 22],
      ["proj/23-base", 23],
    ] as const) {
      const { loader } = build({ ev: prEvent(42), head, config });
      const r = await accept(loader, "review-gate", "pull_request.opened");
      assert.equal(r.lockKey.getValue(), `toheros-o/r-issue-${n}`, head);
    }
  });

  it("Issue 解決不能な PR は pr キーにフォールバックし空文字を返さない", async () => {
    const { loader } = build({ ev: prEvent(42), head: "random/branch" });
    const r = await accept(loader, "review-gate", "pull_request.opened");
    assert.equal(r.lockKey.getValue(), "toheros-o/r-pr-42");
  });

  it("未信頼の実行者は skipped_untrusted で書き込み処理を呼ばない", async () => {
    const { loader, calls } = build({
      ev: issueEvent(7, ["status:backlog", "AI"]),
      permission: "read",
    });
    const r = await accept(loader);
    assert.equal(r.outcome.getValue(), "skipped_untrusted");
    assert.deepEqual(calls, []);
  });

  it("現在ステータスが非該当なら skipped_unmatched で書き込み処理を呼ばない", async () => {
    const { loader, calls } = build({
      ev: issueEvent(7, ["status:done", "AI"]),
    });
    const r = await accept(loader);
    assert.equal(r.outcome.getValue(), "skipped_unmatched");
    assert.deepEqual(calls, []);
  });
});
