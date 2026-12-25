import "reflect-metadata";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import {
  HUMAN_DECISION_COMMENT_MARKER,
  LABEL_AUTO_RELEASE_BLOCKED,
  LABEL_DISCUSSION,
  LABEL_HUMAN_DECISION_REQUIRED,
  META_PATH_NOTICE_START_MARKER,
} from "../core/entities/constants/index.ts";
import {
  type ClientIssueCommentDto,
  type ImplementStageContextDto,
  type IssueContextDto,
  type KanbanLabelSyncRequestDto,
  type PatchArtifactDto,
  serializeEvaluateGateThinkResult,
} from "../core/entities/dto/index.ts";
import {
  type IGitHubHttpClient,
  resolveImplementArtifactPaths,
  ShellExecutor,
} from "../core/entities/utility/index.ts";
import {
  AuthorAssociationVo,
  BodyVo,
  BranchName,
  CommitSha,
  CountVo,
  FlagVo,
  Gate3ReasonCodeVo,
  HeadCiStateVo,
  ImplementOutcomeVo,
  IssueNumber,
  ItemStateVo,
  KanbanStatus,
  LabelName,
  PullRequestNumber,
  RepositorySlug,
  RiskImpact,
  RiskSeverity,
  TextVo,
} from "../core/entities/vo/index.ts";
import type { IClientIssueApi } from "../src/client/interfaces/IClientIssueApi.ts";
import type { IClientLabelApi } from "../src/client/interfaces/IClientLabelApi.ts";
import type { IClientPullRequestApi } from "../src/client/interfaces/IClientPullRequestApi.ts";
import { DI_TYPES } from "../src/DITypes.ts";
import { buildApplyContainer, createContainer } from "../src/di.config.ts";
import type { IAutoMergeGate3Handler } from "../src/handler/interfaces/IAutoMergeGate3Handler.ts";
import type {
  EvaluateGateReloadableContext,
  IEvaluateGateHandler,
} from "../src/handler/interfaces/IEvaluateGateHandler.ts";
import type {
  IImplementApplyHandler,
  IImplementHandler,
  ImplementContextDto,
} from "../src/handler/interfaces/IImplementHandler.ts";
import type { IPromoteReleaseHandler } from "../src/handler/interfaces/IPromoteReleaseHandler.ts";
import type { IRevisePrHandler } from "../src/handler/interfaces/IRevisePrHandler.ts";
import type { IConfigLogic } from "../src/logic/interfaces/IConfigLogic.ts";
import type { IPatchVerificationLogic } from "../src/logic/interfaces/IPatchVerificationLogic.ts";
import type { IKanbanPresenter } from "../src/presenter/interfaces/IKanbanPresenter.ts";
import type { IClaudeRepository } from "../src/repository/interfaces/IClaudeRepository.ts";
import { resolveImplementApplyDecision } from "../src/router/implement/stages/DecisionArtifactHelper.ts";
import type { IGitPublisher } from "../src/workspace/interfaces/IGitPublisher.ts";
import type { IGitWorkspace } from "../src/workspace/interfaces/IGitWorkspace.ts";
import { runImplementFlow } from "./helpers/implementFlow.ts";
import {
  createAutoMergeGate3Context,
  createEvaluateGateContext,
  createImplementContext,
  createPromoteReleaseContext,
} from "./helpers/mocks.ts";

const REPO = new RepositorySlug("mamepon-developers/toheros");
const BASE_SHA = "a".repeat(40);
const COMMIT_SHA = "c".repeat(40);

const makePatchFor = (filePath: string, addedLine = "updated line"): string =>
  [
    `diff --git a/${filePath} b/${filePath}`,
    "index 1111111..2222222 100644",
    `--- a/${filePath}`,
    `+++ b/${filePath}`,
    "@@ -1 +1,2 @@",
    " existing line",
    `+${addedLine}`,
    "",
  ].join("\n");

interface MockGitHubState {
  repoLabels: Map<string, { color: string; description?: string }>;
  issueLabels: Set<string>;
  prLabels: Set<string>;
  issueComments: string[];
  prComments: string[];
  prs: Array<{
    number: number;
    head: string;
    base: string;
    title: string;
    body: string;
    draft: boolean;
  }>;
  gqlCalls: Array<{ query: string; variables?: Record<string, unknown> }>;
  pushedBranches: string[];
  kanbanStatuses: string[];
}

function buildEndToEndHarness(opts?: {
  filePath?: string;
  addedLine?: string;
  extraFiles?: string[];
  branchAllChangedFiles?: string[];
  lastCommitChangedFiles?: string[];
  hasChanges?: boolean;
  pushError?: string;
  qualityGateFail?: boolean;
  unmetIndices?: number[];
  rawConfig?: Record<string, unknown>;
  preCreateDiscussionLabel?: boolean;
  existingPr?: {
    number: number;
    head: string;
    base: string;
    body: string;
    draft: boolean;
  };
  judgeOutput?: {
    impact: string;
    severity: string;
    spec_aligned: boolean;
    reason: string;
  };
}) {
  const c = createContainer({});
  const state: MockGitHubState = {
    repoLabels: new Map([
      ["AI", { color: "7057ff" }],
      ["status:ready", { color: "0969da" }],
      ["status:inprogress", { color: "1a7f37" }],
      ["status:inreview", { color: "fbca04" }],
      ["status:wait", { color: "cf222e" }],
      [LABEL_HUMAN_DECISION_REQUIRED, { color: "b60205" }],
      [LABEL_AUTO_RELEASE_BLOCKED, { color: "d93f0b" }],
      ["auto-release:eligible", { color: "0e8a16" }],
      ["version:minor", { color: "1d76db" }],
    ]),
    issueLabels: new Set(["AI", "status:ready", "impact:low", "severity:low"]),
    prLabels: new Set(["AI"]),
    issueComments: [],
    prComments: [],
    prs: opts?.existingPr
      ? [
          {
            number: opts.existingPr.number,
            head: opts.existingPr.head,
            base: opts.existingPr.base,
            title: "existing",
            body: opts.existingPr.body,
            draft: opts.existingPr.draft,
          },
        ]
      : [],
    gqlCalls: [],
    pushedBranches: [],
    kanbanStatuses: [],
  };
  if (opts?.preCreateDiscussionLabel) {
    state.repoLabels.set(LABEL_DISCUSSION, { color: "d876e3" });
  }

  const http: IGitHubHttpClient = {
    async rest<T>(
      path: string,
      init?: { method?: string; body?: string },
    ): Promise<T> {
      const method = (init?.method ?? "GET").toUpperCase();
      const labelGet = /^\/repos\/[^/]+\/[^/]+\/labels\/([^/]+)$/.exec(path);
      if (labelGet && method === "GET") {
        const name = decodeURIComponent(labelGet[1]);
        const found = state.repoLabels.get(name);
        if (!found) throw new Error(`404 Label not found: ${name}`);
        return { name, ...found } as T;
      }
      if (/^\/repos\/[^/]+\/[^/]+\/labels$/.test(path) && method === "POST") {
        const payload = JSON.parse(init?.body ?? "{}") as {
          name: string;
          color: string;
          description?: string;
        };
        state.repoLabels.set(payload.name, {
          color: payload.color,
          description: payload.description,
        });
        return payload as T;
      }
      const itemLabelsMatch =
        /^\/repos\/[^/]+\/[^/]+\/issues\/(\d+)\/labels(?:\/([^/]+))?$/.exec(
          path,
        );
      if (itemLabelsMatch) {
        const itemNum = Number(itemLabelsMatch[1]);
        const isPr = state.prs.some((p) => p.number === itemNum);
        const target = isPr ? state.prLabels : state.issueLabels;
        if (method === "POST") {
          const { labels = [] } = JSON.parse(init?.body ?? "{}") as {
            labels?: string[];
          };
          for (const l of labels) {
            if (!state.repoLabels.has(l)) {
              throw new Error(`Label "${l}" was not ensured before addLabels`);
            }
            target.add(l);
          }
          return [...target].map((name) => ({ name })) as T;
        }
        if (method === "PUT") {
          const { labels = [] } = JSON.parse(init?.body ?? "{}") as {
            labels?: string[];
          };
          target.clear();
          for (const l of labels) target.add(l);
          return [...target].map((name) => ({ name })) as T;
        }
        if (method === "DELETE" && itemLabelsMatch[2]) {
          target.delete(decodeURIComponent(itemLabelsMatch[2]));
          return {} as T;
        }
      }
      const issueGet = /^\/repos\/[^/]+\/[^/]+\/issues\/(\d+)$/.exec(path);
      if (issueGet && method === "GET") {
        const itemNum = Number(issueGet[1]);
        const isPr = state.prs.some((p) => p.number === itemNum);
        const target = isPr ? state.prLabels : state.issueLabels;
        return {
          number: itemNum,
          state: "open",
          title: "Issue",
          body: "",
          labels: [...target].map((name) => ({ name })),
        } as T;
      }
      if (issueGet && method === "PATCH") {
        return { number: Number(issueGet[1]) } as T;
      }
      const commentPost =
        /^\/repos\/[^/]+\/[^/]+\/issues\/(\d+)\/comments$/.exec(path);
      if (commentPost && method === "POST") {
        const itemNum = Number(commentPost[1]);
        const { body = "" } = JSON.parse(init?.body ?? "{}") as {
          body?: string;
        };
        if (state.prs.some((p) => p.number === itemNum)) {
          state.prComments.push(body);
        } else {
          state.issueComments.push(body);
        }
        return { id: state.issueComments.length + 1, body } as T;
      }
      if (/^\/repos\/[^/]+\/[^/]+\/pulls\?/.test(path) && method === "GET") {
        const u = new URL(`https://api.github.com${path}`);
        const headParam = u.searchParams.get("head") ?? "";
        const branch = headParam.includes(":")
          ? headParam.split(":")[1]
          : headParam;
        const matched = state.prs.filter((p) => p.head === branch);
        return matched.map((p) => ({
          number: p.number,
          html_url: `https://github.com/mamepon-developers/toheros/pull/${p.number}`,
          title: p.title,
          body: p.body,
          draft: p.draft,
          head: { ref: p.head, sha: COMMIT_SHA },
          base: { ref: p.base },
        })) as T;
      }
      if (/^\/repos\/[^/]+\/[^/]+\/pulls$/.test(path) && method === "POST") {
        const payload = JSON.parse(init?.body ?? "{}") as {
          title: string;
          head: string;
          base: string;
          body?: string;
          draft?: boolean;
        };
        const num = 500 + state.prs.length;
        const created = {
          number: num,
          head: payload.head,
          base: payload.base,
          title: payload.title,
          body: payload.body ?? "",
          draft: Boolean(payload.draft),
        };
        state.prs.push(created);
        state.prLabels.add("AI");
        return {
          number: num,
          html_url: `https://github.com/mamepon-developers/toheros/pull/${num}`,
          draft: created.draft,
        } as T;
      }
      const prItemMatch = /^\/repos\/[^/]+\/[^/]+\/pulls\/(\d+)$/.exec(path);
      if (prItemMatch && method === "GET") {
        const pr = state.prs.find((p) => p.number === Number(prItemMatch[1]));
        if (!pr) throw new Error("PR not found");
        return {
          number: pr.number,
          state: "open",
          title: pr.title,
          body: pr.body,
          draft: pr.draft,
          html_url: `https://github.com/mamepon-developers/toheros/pull/${pr.number}`,
          head: { ref: pr.head, sha: COMMIT_SHA },
          base: { ref: pr.base },
          labels: [...state.prLabels].map((name) => ({ name })),
        } as T;
      }
      if (prItemMatch && method === "PATCH") {
        const pr = state.prs.find((p) => p.number === Number(prItemMatch[1]));
        const payload = JSON.parse(init?.body ?? "{}") as {
          title?: string;
          body?: string;
          base?: string;
        };
        if (pr) {
          if (payload.title !== undefined) pr.title = payload.title;
          if (payload.body !== undefined) pr.body = payload.body;
          if (payload.base !== undefined) pr.base = payload.base;
        }
        return {
          number: pr?.number ?? Number(prItemMatch[1]),
          html_url: `https://github.com/mamepon-developers/toheros/pull/${pr?.number ?? prItemMatch[1]}`,
          draft: pr?.draft ?? false,
        } as T;
      }
      if (/\/git\/matching-refs\/tags/.test(path)) return [] as T;
      if (/\/git\/ref\/heads\//.test(path))
        return { ref: path, object: { sha: BASE_SHA } } as T;
      if (/\/git\/refs$/.test(path) && method === "POST") return {} as T;
      if (/\/requested_reviewers$/.test(path)) return {} as T;
      if (/\/check-runs$/.test(path)) return { id: 1 } as T;
      return {} as T;
    },
    async graphql<T>(
      query: string,
      variables?: Record<string, unknown>,
    ): Promise<T> {
      state.gqlCalls.push({ query, variables });
      if (query.includes("pullRequest(number:")) {
        const num = Number(variables?.number);
        const pr = state.prs.find((p) => p.number === num);
        return {
          repository: {
            pullRequest: pr
              ? { id: `PR_node_${pr.number}`, isDraft: pr.draft }
              : null,
          },
        } as T;
      }
      if (query.includes("convertPullRequestToDraft")) {
        const id = String(variables?.pullRequestId ?? "");
        const pr = state.prs.find((p) => `PR_node_${p.number}` === id);
        if (pr) pr.draft = true;
        return {
          convertPullRequestToDraft: { pullRequest: { isDraft: true } },
        } as T;
      }
      return {} as T;
    },
  };

  c.rebind<IGitHubHttpClient>(DI_TYPES.GitHubHttpClient).toConstantValue(http);

  const realKanban = c.get<IKanbanPresenter>(DI_TYPES.KanbanPresenter);
  c.rebind<IKanbanPresenter>(DI_TYPES.KanbanPresenter).toConstantValue({
    ensureLabel: (repo, label, options) =>
      realKanban.ensureLabel(repo, label, options),
    syncVersionLabel: (repo, num, bump, options) =>
      realKanban.syncVersionLabel(repo, num, bump, options),
    syncIssueKanban: async () => ({ projectItemId: null }),
    syncIssueLabels: async (req: KanbanLabelSyncRequestDto) => {
      if (req.status) {
        const nextStatusLabel = `status:${req.status.getValue()}`;
        state.kanbanStatuses.push(req.status.getValue());
        for (const existing of [...state.issueLabels]) {
          if (existing.startsWith("status:"))
            state.issueLabels.delete(existing);
        }
        state.issueLabels.add(nextStatusLabel);
      }
    },
  } as IKanbanPresenter);

  const primaryFile = opts?.filePath ?? "prompts/implementer.md";
  const allPatchFiles = [primaryFile, ...(opts?.extraFiles ?? [])];
  const combinedPatch = allPatchFiles
    .map((f, i) =>
      makePatchFor(f, i === 0 ? (opts?.addedLine ?? "updated") : "extra"),
    )
    .join("");
  const artifact: PatchArtifactDto = {
    baseSha: CommitSha.of(BASE_SHA),
    patch: new TextVo(opts?.hasChanges === false ? "" : combinedPatch),
    changedFiles:
      opts?.hasChanges === false ? [] : allPatchFiles.map((f) => new TextVo(f)),
    modeChanges: [],
  };

  c.rebind(DI_TYPES.ShellExecutor).toConstantValue(
    new ShellExecutor({
      runFn: (cmd) => {
        if (opts?.qualityGateFail && cmd.includes("lint")) {
          throw new Error("lint failed");
        }
      },
      captureFn: () => "",
    }),
  );

  c.rebind<IClaudeRepository>(DI_TYPES.ClaudeRepository).toConstantValue({
    extractJson: <T>(s: string) => JSON.parse(s) as T,
    runAgent: async () => {},
    runJson: async <T>() =>
      ({
        verified_indices: opts?.unmetIndices?.length ? [] : [0],
        unmet_required_indices: opts?.unmetIndices ?? [],
        ...(opts?.judgeOutput ?? {
          impact: "Low",
          severity: "Low",
          spec_aligned: true,
          reason: "ok",
        }),
      }) as T,
  });

  c.rebind<IGitWorkspace>(DI_TYPES.GitWorkspace).toConstantValue({
    checkoutBranch: () => {},
    checkoutCommit: () => {},
    remoteBranchSha: () => null,
    diffAgainst: () => combinedPatch,
    diffWorkingTreeAgainst: () => combinedPatch,
    changedFiles: () => opts?.branchAllChangedFiles ?? allPatchFiles,
    listChangedAndWorkingTreeFiles: () => opts?.branchAllChangedFiles ?? [],
    fetchBase: () => {},
    diffLastCommit: () => combinedPatch,
    changedFilesInLastCommit: () =>
      opts?.lastCommitChangedFiles ?? allPatchFiles,
    numstatAgainst: () => allPatchFiles.map((f) => `2\t0\t${f}`).join("\n"),
    conflictedFiles: () => [],
    hasUncommittedChanges: () => opts?.hasChanges ?? true,
    headSha: () => CommitSha.of(BASE_SHA),
    exportPatch: () => artifact,
  });

  c.rebind<IGitPublisher>(DI_TYPES.GitPublisher).toConstantValue({
    applyVerified: () => CommitSha.of(COMMIT_SHA),
    push: (branch) => {
      if (opts?.pushError) throw new Error(opts.pushError);
      state.pushedBranches.push(branch.getValue());
    },
    rebaseOnto: (base) => ({
      branch: base,
      headSha: CommitSha.of(COMMIT_SHA),
      rebased: new FlagVo(false),
      conflictedFiles: [],
    }),
  });

  const configLogic = c.get<IConfigLogic>(DI_TYPES.ConfigLogic);
  const rawGuardrails = (opts?.rawConfig?.guardrails ?? {}) as Record<
    string,
    unknown
  >;
  const config = configLogic.normalizeConfig({
    branches: {
      projectBase: "feature/base-issue-{{ISSUE_NUMBER}}",
    },
    ...(opts?.rawConfig ?? {}),
    guardrails: {
      protectedGlobs: [
        "prompts/**",
        "CLAUDE.md",
        "package.json",
        "pnpm-lock.yaml",
        "**/Dockerfile",
      ],
      riskFloors: [
        {
          globs: ["src/payment/**"],
          impact: "High",
          severity: "Medium",
        },
        {
          globs: ["src/docs/**"],
          impact: "Medium",
          severity: "Low",
        },
      ],
      ...rawGuardrails,
    },
  });

  const makeIssue = (num = 1360): IssueContextDto => ({
    repository: REPO,
    issueNumber: new IssueNumber(num),
    state: ItemStateVo.Open,
    title: new TextVo("feat(gate2): meta path handling"),
    body: new BodyVo("## Acceptance Criteria\n- [ ] AC1"),
    labels: [...state.issueLabels].map((l) => new LabelName(l)),
    status: KanbanStatus.Ready,
    impact: RiskImpact.Low,
    severity: RiskSeverity.Low,
  });

  const toCommentDtos = (): ClientIssueCommentDto[] =>
    state.issueComments.map((body) => ({
      body: new BodyVo(body),
      authorAssociation: AuthorAssociationVo.fromNullable("CONTRIBUTOR"),
      user: null,
    }));

  const makeImplementCtx = (
    overrides?: Partial<ImplementContextDto>,
  ): ImplementContextDto => {
    const prApi = c.get<IClientPullRequestApi>(DI_TYPES.ClientPullRequestApi);
    return createImplementContext({
      issue: makeIssue(),
      config,
      defaultBranch: new BranchName("develop"),
      issueComments: toCommentDtos(),
      detectOpenPullRequest: async (wb) =>
        (await prApi.findOpenByHead(REPO, wb))?.pullRequestNumber ?? null,
      ...overrides,
    });
  };

  return {
    c,
    state,
    config,
    makeIssue,
    toCommentDtos,
    makeImplementCtx,
    implement: c.get<IImplementHandler>(DI_TYPES.ImplementHandler),
    implementApply: c.get<IImplementApplyHandler>(
      DI_TYPES.ImplementApplyHandler,
    ),
    evaluateGate: c.get<IEvaluateGateHandler>(DI_TYPES.EvaluateGateHandler),
    revisePr: c.get<IRevisePrHandler>(DI_TYPES.RevisePrHandler),
    promoteRelease: c.get<IPromoteReleaseHandler>(
      DI_TYPES.PromoteReleaseHandler,
    ),
    autoMergeGate3: c.get<IAutoMergeGate3Handler>(
      DI_TYPES.AutoMergeGate3Handler,
    ),
    patchVerifier: c.get<IPatchVerificationLogic>(
      DI_TYPES.PatchVerificationLogic,
    ),
    labelApi: c.get<IClientLabelApi>(DI_TYPES.ClientLabelApi),
    issueApi: c.get<IClientIssueApi>(DI_TYPES.ClientIssueApi),
  };
}

describe("Issue #1360: Gate 2 meta path 違反時の Draft PR 作成と Wait 移行", () => {
  it("protectedGlobs に一致する変更で失敗終了せず Draft PR を 1 件作成し、discussion 付与（未作成ラベル自動作成）・AI 剥奪・Wait 移行・該当パス記録を行う", async () => {
    const h = buildEndToEndHarness({
      filePath: "prompts/implementer.md",
      preCreateDiscussionLabel: false,
    });
    assert.equal(h.state.repoLabels.has(LABEL_DISCUSSION), false);

    const res = await runImplementFlow(h.implement, h.makeImplementCtx());
    assert.equal(res.success, true);
    assert.equal(
      res.data?.outcome.equals(ImplementOutcomeVo.EscalatedWait),
      true,
    );

    // Draft PR が 1 件だけ作成されている
    assert.equal(h.state.prs.length, 1);
    const pr = h.state.prs[0];
    assert.equal(pr.draft, true);
    assert.match(pr.body, new RegExp(META_PATH_NOTICE_START_MARKER));
    assert.match(pr.body, /guardrails\.protectedGlobs/);
    assert.match(pr.body, /prompts\/implementer\.md/);

    // discussion ラベルがリポジトリに未作成でも自動作成され、Issue / PR 双方が discussion あり・AI なしになる
    assert.equal(h.state.repoLabels.has(LABEL_DISCUSSION), true);
    assert.equal(h.state.issueLabels.has("status:wait"), true);
    assert.equal(h.state.issueLabels.has(LABEL_DISCUSSION), true);
    assert.equal(h.state.issueLabels.has("AI"), false);
    assert.equal(h.state.prLabels.has(LABEL_DISCUSSION), true);
    assert.equal(h.state.prLabels.has("AI"), false);
    assert.equal(h.state.prLabels.has(LABEL_AUTO_RELEASE_BLOCKED), true);

    // Issue コメントにも違反内容と該当パスが記録される
    assert.equal(h.state.issueComments.length, 1);
    assert.match(h.state.issueComments[0], /prompts\/implementer\.md/);
    assert.match(
      h.state.issueComments[0],
      new RegExp(HUMAN_DECISION_COMMENT_MARKER),
    );
  });

  it("riskFloors のリスク引き上げが原因の Gate 2 マトリクス違反では既存 PR を GraphQL で Draft 変換し、Issue/PR を discussion + AI なし + Wait に移行する", async () => {
    const h = buildEndToEndHarness({
      filePath: "src/payment/checkout.ts",
      existingPr: {
        number: 601,
        head: "feature/issue-1360",
        base: "feature/tag-0.1.0",
        body: "Closes #1360",
        draft: false,
      },
      judgeOutput: {
        impact: "Low",
        severity: "Low",
        spec_aligned: true,
        reason: "シンプルな変更です",
      },
    });
    const evalCtx: EvaluateGateReloadableContext = createEvaluateGateContext({
      pullRequest: {
        repository: REPO,
        pullRequestNumber: new PullRequestNumber(601),
        linkedIssueNumber: new IssueNumber(1360),
        headBranch: new BranchName("feature/issue-1360"),
        baseBranch: new BranchName("feature/tag-0.1.0"),
        title: new TextVo("feat: payment"),
        body: new BodyVo("Closes #1360"),
        labels: [new LabelName("AI")],
        headSha: CommitSha.of(COMMIT_SHA),
        draft: new FlagVo(false),
      },
      linkedIssue: {
        ...h.makeIssue(1360),
        status: KanbanStatus.InReview,
      },
      linkedIssueComments: h.toCommentDtos(),
      config: h.config,
      numstatOutput: new TextVo("4\t1\tsrc/payment/checkout.ts"),
      rawDiffOutput: new TextVo(makePatchFor("src/payment/checkout.ts")),
    });

    const thinkRes = await h.evaluateGate.think(evalCtx);
    assert.equal(thinkRes.success, true);
    assert.ok(thinkRes.data);
    assert.equal(thinkRes.data.verdict.getValue(), "wait");
    assert.equal(thinkRes.data.audit?.metaPathViolations?.length, 1);
    assert.match(
      thinkRes.data.audit?.metaPathViolations?.[0]?.getValue() ?? "",
      /src\/payment\/checkout\.ts/,
    );

    const serialized = JSON.parse(
      serializeEvaluateGateThinkResult(thinkRes.data),
    ) as unknown;
    const applyRes = await h.evaluateGate.apply(evalCtx, serialized);
    assert.equal(applyRes.success, true);

    // GraphQL convertPullRequestToDraft が呼ばれ PR が Draft になっている
    assert.equal(h.state.prs[0].draft, true);
    assert.equal(
      h.state.gqlCalls.some((g) =>
        g.query.includes("convertPullRequestToDraft"),
      ),
      true,
    );
    assert.match(h.state.prs[0].body, /guardrails\.riskFloors/);
    assert.match(h.state.prs[0].body, /src\/payment\/checkout\.ts/);

    // Issue / PR 双方のラベルとステータス
    assert.equal(h.state.issueLabels.has("status:wait"), true);
    assert.equal(h.state.issueLabels.has(LABEL_DISCUSSION), true);
    assert.equal(h.state.issueLabels.has("AI"), false);
    assert.equal(h.state.prLabels.has(LABEL_DISCUSSION), true);
    assert.equal(h.state.prLabels.has("AI"), false);
    assert.equal(h.state.prLabels.has(LABEL_AUTO_RELEASE_BLOCKED), true);
    assert.equal(h.state.issueComments.length, 1);
    assert.match(h.state.issueComments[0], /src\/payment\/checkout\.ts/);
  });

  it("riskFloors に一致しても許容セル内（Medium × Low）に収まる場合は従来どおり approve となり Draft 化しない", async () => {
    const h = buildEndToEndHarness({
      filePath: "src/docs/guide.md",
      existingPr: {
        number: 602,
        head: "feature/issue-1360",
        base: "feature/tag-0.1.0",
        body: "Closes #1360",
        draft: false,
      },
      judgeOutput: {
        impact: "Low",
        severity: "Low",
        spec_aligned: true,
        reason: "docs update",
      },
    });
    const evalCtx: EvaluateGateReloadableContext = createEvaluateGateContext({
      pullRequest: {
        repository: REPO,
        pullRequestNumber: new PullRequestNumber(602),
        linkedIssueNumber: new IssueNumber(1360),
        headBranch: new BranchName("feature/issue-1360"),
        baseBranch: new BranchName("feature/tag-0.1.0"),
        title: new TextVo("docs: guide"),
        body: new BodyVo("Closes #1360"),
        labels: [new LabelName("AI")],
        headSha: CommitSha.of(COMMIT_SHA),
        draft: new FlagVo(false),
      },
      linkedIssue: { ...h.makeIssue(1360), status: KanbanStatus.InReview },
      config: h.config,
      numstatOutput: new TextVo("2\t0\tsrc/docs/guide.md"),
      rawDiffOutput: new TextVo(makePatchFor("src/docs/guide.md")),
    });
    const thinkRes = await h.evaluateGate.think(evalCtx);
    assert.ok(thinkRes.success && thinkRes.data);
    assert.equal(thinkRes.data.verdict.getValue(), "approve");
    assert.equal(thinkRes.data.audit?.metaPathViolations, undefined);

    const applyRes = await h.evaluateGate.apply(
      evalCtx,
      JSON.parse(serializeEvaluateGateThinkResult(thinkRes.data)),
    );
    assert.equal(applyRes.success, true);
    assert.equal(h.state.prs[0].draft, false);
    assert.equal(h.state.prLabels.has("auto-release:eligible"), true);
    assert.equal(h.state.prLabels.has(LABEL_DISCUSSION), false);
  });

  it("他の Gate 2 違反（maxChangedFiles 超過 / 品質ゲート失敗 / spec_aligned=false）が併存する場合は現行の失敗・Wait 挙動を維持する", async () => {
    // 1. maxChangedFiles 超過 + protectedGlobs
    const hMax = buildEndToEndHarness({
      filePath: "prompts/review-judge.md",
      extraFiles: ["src/1.ts", "src/2.ts"],
      rawConfig: {
        guardrails: {
          gate2: { maxChangedFiles: 2 },
          protectedGlobs: ["prompts/**"],
        },
      },
    });
    const resMax = await runImplementFlow(
      hMax.implement,
      hMax.makeImplementCtx(),
    );
    assert.equal(resMax.success, false);
    assert.equal(hMax.state.prs.length, 0);
    assert.equal(hMax.state.pushedBranches.length, 0);

    // 2. 品質ゲート失敗 + protectedGlobs
    const hGate = buildEndToEndHarness({
      filePath: "prompts/review-judge.md",
      qualityGateFail: true,
    });
    const resGate = await runImplementFlow(
      hGate.implement,
      hGate.makeImplementCtx(),
    );
    assert.equal(resGate.success, false);
    assert.equal(hGate.state.prs.length, 0);
    assert.equal(hGate.state.pushedBranches.length, 0);

    // 3. spec_aligned=false + riskFloors -> Draft 変換や discussion 付与を行わず既存 Wait
    const hSpec = buildEndToEndHarness({
      filePath: "src/payment/checkout.ts",
      existingPr: {
        number: 603,
        head: "feature/issue-1360",
        base: "feature/tag-0.1.0",
        body: "Closes #1360",
        draft: false,
      },
      judgeOutput: {
        impact: "Low",
        severity: "Low",
        spec_aligned: false,
        reason: "仕様不一致",
      },
    });
    const evalCtx: EvaluateGateReloadableContext = createEvaluateGateContext({
      pullRequest: {
        repository: REPO,
        pullRequestNumber: new PullRequestNumber(603),
        linkedIssueNumber: new IssueNumber(1360),
        headBranch: new BranchName("feature/issue-1360"),
        baseBranch: new BranchName("feature/tag-0.1.0"),
        title: new TextVo("feat: payment"),
        body: new BodyVo("Closes #1360"),
        labels: [new LabelName("AI")],
        headSha: CommitSha.of(COMMIT_SHA),
      },
      linkedIssue: { ...hSpec.makeIssue(1360), status: KanbanStatus.InReview },
      config: hSpec.config,
      numstatOutput: new TextVo("4\t1\tsrc/payment/checkout.ts"),
      rawDiffOutput: new TextVo(makePatchFor("src/payment/checkout.ts")),
    });
    const thinkSpec = await hSpec.evaluateGate.think(evalCtx);
    assert.ok(thinkSpec.success && thinkSpec.data);
    assert.equal(thinkSpec.data.audit?.metaPathViolations, undefined);
    await hSpec.evaluateGate.apply(
      evalCtx,
      JSON.parse(serializeEvaluateGateThinkResult(thinkSpec.data)),
    );
    assert.equal(hSpec.state.prs[0].draft, false);
    assert.equal(hSpec.state.prLabels.has(LABEL_DISCUSSION), false);
  });

  it("CI やビルドの実行定義ファイル（package.json / Dockerfile / .github/workflows/**）は push も PR 作成も行わず、理由と該当パスを Issue に記録して Wait に移行する", async () => {
    for (const execFile of ["package.json", "docker/Dockerfile"]) {
      const h = buildEndToEndHarness({ filePath: execFile });
      const res = await runImplementFlow(h.implement, h.makeImplementCtx());
      assert.equal(res.success, true);
      assert.equal(
        res.data?.outcome.equals(ImplementOutcomeVo.EscalatedWait),
        true,
      );
      assert.equal(h.state.pushedBranches.length, 0);
      assert.equal(h.state.prs.length, 0);
      assert.equal(h.state.issueLabels.has("status:wait"), true);
      assert.equal(h.state.issueLabels.has("AI"), false);
      assert.match(h.state.issueComments[0] ?? "", new RegExp(execFile));
    }

    const hWf = buildEndToEndHarness({
      filePath: ".github/workflows/ci.yml",
    });
    const resWf = await runImplementFlow(hWf.implement, hWf.makeImplementCtx());
    assert.equal(resWf.success, false);
    assert.equal(hWf.state.pushedBranches.length, 0);
    assert.equal(hWf.state.prs.length, 0);
    assert.equal(hWf.state.issueLabels.has("status:wait"), true);
    assert.match(
      hWf.state.issueComments[0] ?? "",
      /\.github\/workflows\/ci\.yml/,
    );
  });

  it("meta path Draft PR 経路の追加行に秘密鍵ヘッダーやトークンが含まれる場合は push も PR 作成も行わず、秘密値そのものを出さずに Wait へ移行する", async () => {
    const fakeToken = `ghp_${"A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8"}`;
    const hToken = buildEndToEndHarness({
      filePath: "prompts/review-judge.md",
      addedLine: `export TOKEN=${fakeToken}`,
    });
    const resToken = await runImplementFlow(
      hToken.implement,
      hToken.makeImplementCtx(),
    );
    assert.equal(resToken.success, true);
    assert.equal(
      resToken.data?.outcome.equals(ImplementOutcomeVo.EscalatedWait),
      true,
    );
    assert.equal(hToken.state.pushedBranches.length, 0);
    assert.equal(hToken.state.prs.length, 0);
    assert.equal(hToken.state.issueLabels.has("status:wait"), true);
    assert.match(
      hToken.state.issueComments[0] ?? "",
      /prompts\/review-judge\.md/,
    );
    assert.match(hToken.state.issueComments[0] ?? "", /github-token/);
    assert.equal(
      (hToken.state.issueComments[0] ?? "").includes(fakeToken),
      false,
    );

    const keyHeader = `-----BEGIN ${"RSA PRIVATE KEY"}-----`;
    const hKey = buildEndToEndHarness({
      filePath: "prompts/implementer.md",
      addedLine: keyHeader,
    });
    const resKey = await runImplementFlow(
      hKey.implement,
      hKey.makeImplementCtx(),
    );
    assert.equal(resKey.success, true);
    assert.equal(hKey.state.pushedBranches.length, 0);
    assert.equal(hKey.state.prs.length, 0);
    assert.match(hKey.state.issueComments[0] ?? "", /private-key-header/);
    assert.equal(
      (hKey.state.issueComments[0] ?? "").includes(keyHeader),
      false,
    );
  });

  it("meta path ブランチの push が権限不足・ブランチ保護等で失敗した場合は PR を作成せず、理由と該当パスを Issue に記録して Wait に移行する", async () => {
    const h = buildEndToEndHarness({
      filePath: "prompts/review-judge.md",
      pushError:
        "remote: error: GH006: Protected branch update failed or refusing to allow an integration to update protected path",
    });
    const res = await runImplementFlow(h.implement, h.makeImplementCtx());
    assert.equal(res.success, true);
    assert.equal(
      res.data?.outcome.equals(ImplementOutcomeVo.EscalatedWait),
      true,
    );
    assert.equal(h.state.prs.length, 0);
    assert.equal(h.state.issueLabels.has("status:wait"), true);
    assert.equal(h.state.issueLabels.has("AI"), false);
    assert.match(h.state.issueComments[0] ?? "", /prompts\/review-judge\.md/);
    assert.match(h.state.issueComments[0] ?? "", /push/);
  });

  it("Decide ステージで停止した場合は Decide で停止したことと理由を Issue に明記し、後続の実装や PR 作成を行わない", async () => {
    const dir = mkdtempSync(join(tmpdir(), "gate2-decide-stop-"));
    try {
      const h = buildEndToEndHarness({ filePath: "src/normal.ts" });
      const ctx = h.makeImplementCtx({ artifactDir: dir });
      const prep = await h.implement.prepare(ctx);
      assert.equal(prep.success, true);
      assert.ok(prep.data);

      const { decisionResultPath } = resolveImplementArtifactPaths(dir);
      writeFileSync(
        decisionResultPath,
        JSON.stringify({
          outcome: "wait",
          waitReason: "human_decision_required",
          decision: {
            reason: "保護対象ドキュメントの方針確認が必要です。",
          },
        }),
        "utf8",
      );

      const stageCtx: ImplementStageContextDto = {
        issue: ctx.issue,
        config: ctx.config,
        defaultBranch: ctx.defaultBranch,
        issueComments: ctx.issueComments,
        artifactDir: new TextVo(dir),
      };
      const resolved = resolveImplementApplyDecision(
        stageCtx,
        prep.data,
        decisionResultPath,
        {},
      );
      assert.ok(resolved.earlyExit);
      assert.equal(resolved.earlyExit.thought, null);

      assert.ok(h.implementApply.escalateWait);
      const applied = await h.implementApply.escalateWait(
        stageCtx,
        resolved.prepared,
      );
      assert.equal(applied.success, true);
      assert.equal(
        applied.data?.outcome.equals(ImplementOutcomeVo.EscalatedWait),
        true,
      );
      assert.equal(h.state.pushedBranches.length, 0);
      assert.equal(h.state.prs.length, 0);
      assert.equal(h.state.issueLabels.has("status:wait"), true);
      assert.match(
        h.state.issueComments[0] ?? "",
        /Decide ステージで停止しました/,
      );
      assert.match(
        h.state.issueComments[0] ?? "",
        /保護対象ドキュメントの方針確認が必要です。/,
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("Think まで進んだが差分が空だった場合は PR を作成せず、理由を Issue に記録して Wait に移行する", async () => {
    const h = buildEndToEndHarness({
      filePath: "src/feature.ts",
      hasChanges: false,
    });
    const res = await runImplementFlow(h.implement, h.makeImplementCtx());
    assert.equal(h.state.pushedBranches.length, 0);
    assert.equal(h.state.prs.length, 0);
    assert.equal(h.state.issueLabels.has("status:wait"), true);
    assert.equal(h.state.issueLabels.has("AI"), false);
    assert.equal(h.state.issueComments.length, 1);
    assert.match(h.state.issueComments[0], /差分が空/);
    assert.equal(res.success, false);
  });

  it("同一 Issue で再実行しても重複する PR や重複する Wait コメントを作らず既存 Draft PR を更新する", async () => {
    const h = buildEndToEndHarness({ filePath: "prompts/implementer.md" });

    const first = await runImplementFlow(h.implement, h.makeImplementCtx());
    assert.equal(first.success, true);
    assert.equal(h.state.prs.length, 1);
    assert.equal(h.state.issueComments.length, 1);

    // 人間コメント無しで human-decision-required を外し AI + status:ready が再付与されて同一違反で再実行されたケース
    h.state.issueLabels.delete(LABEL_HUMAN_DECISION_REQUIRED);
    h.state.issueLabels.add("AI");
    h.state.issueLabels.delete("status:wait");
    h.state.issueLabels.add("status:ready");

    const second = await runImplementFlow(h.implement, h.makeImplementCtx());
    assert.equal(second.success, true);
    assert.equal(h.state.prs.length, 1);
    assert.equal(h.state.prs[0].draft, true);
    const markerOccurrences =
      h.state.prs[0].body.split(META_PATH_NOTICE_START_MARKER).length - 1;
    assert.equal(markerOccurrences, 1);
    assert.equal(
      h.state.issueComments.length,
      1,
      JSON.stringify(h.state.issueComments),
    );
  });

  it("親 Issue（TaskGroup）配下の子 Issue で meta path 違反が起きた場合、Draft PR の base は親の統合ブランチになり develop を向かない", async () => {
    const h = buildEndToEndHarness({ filePath: "prompts/review-judge.md" });
    const childCtx = h.makeImplementCtx({
      issue: h.makeIssue(1361),
      parentIssueNumber: new IssueNumber(1300),
      parentLabels: [new LabelName("status:taskgroup")],
      projectBranchExists: true,
    });
    const res = await runImplementFlow(h.implement, childCtx);
    assert.equal(res.success, true);
    assert.equal(h.state.prs.length, 1);
    assert.equal(h.state.prs[0].draft, true);
    assert.equal(h.state.prs[0].base, "feature/base-issue-1300");
    assert.notEqual(h.state.prs[0].base, "develop");
  });

  it("Draft PR は自動レビュー・自動修正・自動リベース・自動マージの対象外となり、人間が AI 再付与後に再開した場合は今回の差分のみ検査し自動マージは無効のまま維持する", async () => {
    const h = buildEndToEndHarness({
      filePath: "src/followup.ts",
      branchAllChangedFiles: ["prompts/implementer.md", "src/followup.ts"],
      lastCommitChangedFiles: ["src/followup.ts"],
      existingPr: {
        number: 700,
        head: "ai/issue-1360",
        base: "feature/tag-0.1.0",
        body: "Closes #1360",
        draft: true,
      },
    });

    const draftPrDto = {
      repository: REPO,
      pullRequestNumber: new PullRequestNumber(700),
      linkedIssueNumber: new IssueNumber(1360),
      headBranch: new BranchName("feature/issue-1360"),
      baseBranch: new BranchName("feature/tag-0.1.0"),
      title: new TextVo("Draft meta PR"),
      body: new BodyVo("Closes #1360"),
      labels: [new LabelName("AI"), new LabelName("auto-release:eligible")],
      headSha: CommitSha.of(COMMIT_SHA),
      draft: new FlagVo(true),
    };

    // 1. 自動レビュー (EvaluateGateHandler) 除外
    const gateThink = await h.evaluateGate.think(
      createEvaluateGateContext({
        pullRequest: draftPrDto,
        linkedIssue: { ...h.makeIssue(1360), status: KanbanStatus.InReview },
        config: h.config,
      }),
    );
    assert.equal(gateThink.success, true);
    assert.equal(gateThink.data, null);

    // 2. 自動修正 (RevisePrHandler) 除外
    const revPrep = await h.revisePr.prepare({
      pullRequest: draftPrDto,
      prState: ItemStateVo.Open,
      linkedIssue: { ...h.makeIssue(1360), status: KanbanStatus.InReview },
      reviews: [],
      inlineComments: [],
      config: h.config,
      isCiFailureTrigger: new FlagVo(true),
      failedCheckRuns: [
        {
          name: new TextVo("test"),
          conclusion: new TextVo("failure"),
          detailsUrl: null,
          summary: new TextVo("fail"),
        },
      ],
    });
    assert.equal(revPrep.success, true);
    assert.equal(revPrep.data?.outcome.getValue(), "skipped");

    // 3. 自動リベース / 自動マージ (PromoteReleaseHandler & AutoMergeGate3Handler) 除外
    const promoPrep = await h.promoteRelease.prepare(
      createPromoteReleaseContext({
        pullRequest: draftPrDto,
        prState: ItemStateVo.Open,
        linkedIssue: { ...h.makeIssue(1360), status: KanbanStatus.InReview },
        config: h.config,
        defaultBranch: new BranchName("develop"),
        mergeable: true,
        mergeableState: "clean",
        headCiState: HeadCiStateVo.fromNullable("success"),
      }),
    );
    assert.equal(promoPrep.success, true);
    assert.equal(promoPrep.data?.result?.outcome.getValue(), "skipped");

    const gate3Res = await h.autoMergeGate3.handle(
      createAutoMergeGate3Context({
        pullRequest: draftPrDto,
        prState: ItemStateVo.Open,
        linkedIssue: { ...h.makeIssue(1360), status: KanbanStatus.InReview },
        config: buildApplyContainer({})
          .get<IConfigLogic>(DI_TYPES.ConfigLogic)
          .normalizeConfig({ guardrails: { gate3: { enabled: true } } }),
        defaultBranch: new BranchName("develop"),
        changedFiles: 1,
        changedLines: 2,
        changedFileStats: [
          {
            filename: new TextVo("src/followup.ts"),
            additions: new CountVo(2),
            deletions: new CountVo(0),
          },
        ],
        protectedPathChanged: false,
        mergeable: true,
        mergeableState: "clean",
        ciSucceeded: true,
        unresolvedReviewComments: 0,
        isParentProjectPr: false,
        isProjectChildPr: false,
      }),
    );
    assert.equal(gate3Res.success, true);
    assert.equal(
      gate3Res.data?.reasonCode.equals(Gate3ReasonCodeVo.NotMergeable),
      true,
    );

    // 4. 人間が AI + status:ready を再付与して再開: 既存ブランチ上の meta path 変更は許容しつつ今回差分のみ検査し、auto-release:blocked を維持する
    const resumed = await runImplementFlow(h.implement, h.makeImplementCtx());
    assert.equal(resumed.success, true);
    assert.equal(
      resumed.data?.outcome.equals(ImplementOutcomeVo.Implemented),
      true,
    );
    assert.equal(h.state.prLabels.has(LABEL_AUTO_RELEASE_BLOCKED), true);

    // 5. 再開後の差分に新たな meta path 変更が含まれる場合は再び Wait に移行する
    const hNewMeta = buildEndToEndHarness({
      filePath: "prompts/review-judge.md",
      branchAllChangedFiles: ["prompts/implementer.md"],
      lastCommitChangedFiles: ["prompts/review-judge.md"],
      existingPr: {
        number: 700,
        head: "ai/issue-1360",
        base: "feature/tag-0.1.0",
        body: "Closes #1360",
        draft: false,
      },
    });
    const resumedMeta = await runImplementFlow(
      hNewMeta.implement,
      hNewMeta.makeImplementCtx(),
    );
    assert.equal(resumedMeta.success, true);
    assert.equal(
      resumedMeta.data?.outcome.equals(ImplementOutcomeVo.EscalatedWait),
      true,
    );
    assert.equal(hNewMeta.state.prs[0].draft, true);
    assert.equal(hNewMeta.state.issueLabels.has("status:wait"), true);
  });

  it("Gate 2 違反がない通常変更では従来どおり非 Draft PR を作成し InReview へ遷移する", async () => {
    const h = buildEndToEndHarness({ filePath: "src/normal-feature.ts" });
    const res = await runImplementFlow(h.implement, h.makeImplementCtx());
    assert.equal(res.success, true);
    assert.equal(
      res.data?.outcome.equals(ImplementOutcomeVo.Implemented),
      true,
    );
    assert.equal(h.state.prs.length, 1);
    assert.equal(h.state.prs[0].draft, false);
    assert.equal(h.state.prLabels.has("AI"), true);
    assert.equal(h.state.prLabels.has(LABEL_DISCUSSION), false);
    assert.equal(h.state.issueLabels.has("status:inreview"), true);
  });
});
