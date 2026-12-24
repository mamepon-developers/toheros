import "reflect-metadata";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import type { IssueContextDto } from "../core/entities/dto/index.ts";
import * as vo from "../core/entities/vo/index.ts";
import { DI_TYPES } from "../src/DITypes.ts";
import { createContainer } from "../src/di.config.ts";
import type { IDecomposeProjectHandler } from "../src/handler/interfaces/IDecomposeProjectHandler.ts";
import { BranchLogic } from "../src/logic/implement/BranchLogic.ts";
import { KanbanLogic } from "../src/logic/implement/KanbanLogic.ts";
import { ProjectLogic } from "../src/logic/implement/ProjectLogic.ts";
import { RiskLogic } from "../src/logic/implement/RiskLogic.ts";
import type { IConfigLogic } from "../src/logic/interfaces/IConfigLogic.ts";
import { createDecomposeProjectContext } from "./helpers/mocks.ts";
import {
  parseWorkflowYaml,
  type YamlObject,
} from "./helpers/workflow-yaml-parser.ts";

const REPO_ROOT = join(import.meta.dirname, "..");
const PARENT_REPO = "mamepon-developers/project";
const CHILD_REPO = "mamepon-developers/toheros";
const SPEC_MARKER = "<!-- ai-spec-generated -->";
const DECOMPOSED_MARKER = "<!-- ai-project-decomposed -->";

function runDecomposerForStatus(opts: {
  statusLabel: "status:projectgroup" | "status:taskgroup";
  kanbanStatus: vo.KanbanStatus;
  rawConfig?: Record<string, unknown>;
  childRepositories?: string[];
  claudeOut: unknown;
}) {
  const c = createContainer({}),
    createdIssues: Array<{ repo: string; title: string }> = [],
    updatedBodies: Array<{ repo: string; num: number; body: string }> = [],
    addedLabels: Array<{ repo: string; num: number; labels: string[] }> = [],
    syncedLabels: Array<{
      repo: string;
      num: number;
      status?: string;
      impact?: string;
      severity?: string;
      projectNumber?: number | null;
    }> = [],
    syncedVersions: Array<{ repo: string; num: number; bump: string }> = [],
    linkedSubIssues: Array<{
      repo: string;
      parent: number;
      child: number;
      childRepository?: string;
    }> = [],
    createdBranches: Array<{ repo: string; branch: string; base: string }> = [],
    postedComments: string[] = [];
  let seq = 800;

  c.rebind(DI_TYPES.KanbanPresenter).toConstantValue({
    ensureLabel: async () => {},
    syncVersionLabel: async (
      r: vo.RepositorySlug,
      n: vo.IssueNumber,
      v: vo.VersionBumpVo,
    ) =>
      void syncedVersions.push({
        repo: r.getValue(),
        num: n.getValue(),
        bump: v.getValue(),
      }),
    syncIssueLabels: async (i: {
      repository: vo.RepositorySlug;
      issueNumber: vo.IssueNumber;
      board?: { projectNumber?: vo.CountVo | null };
      status?: vo.KanbanStatus | null;
      impact?: vo.RiskImpact | null;
      severity?: vo.RiskSeverity | null;
    }) =>
      void syncedLabels.push({
        repo: i.repository.getValue(),
        num: i.issueNumber.getValue(),
        status: i.status?.getValue(),
        impact: i.impact?.getValue(),
        severity: i.severity?.getValue(),
        projectNumber: i.board?.projectNumber?.getValue() ?? null,
      }),
    syncIssueKanban: async () => ({ projectItemId: "P1" }),
  });
  c.rebind(DI_TYPES.ClientLabelApi).toConstantValue({
    addLabels: async (
      r: vo.TrackerScopeVo,
      n: vo.IssueNumber,
      labels: readonly (vo.LabelName | string)[],
    ) =>
      void addedLabels.push({
        repo: r.getValue(),
        num: n.getValue(),
        labels: labels.map((l) => (typeof l === "string" ? l : l.getValue())),
      }),
  });
  c.rebind(DI_TYPES.ClientPullRequestApi).toConstantValue({
    listTags: async () => [],
    branchExists: async () => true,
    createBranchFromBase: async (
      r: vo.RepositorySlug,
      branch: vo.BranchName,
      base: vo.BranchName,
    ) => {
      createdBranches.push({
        repo: r.getValue(),
        branch: branch.getValue(),
        base: base.getValue(),
      });
      return vo.BranchCreateResultVo.Created;
    },
  });
  c.rebind(DI_TYPES.ClientIssueApi).toConstantValue({
    updateBody: async (r: vo.RepositorySlug, i: vo.IssueNumber, body: string) =>
      void updatedBodies.push({
        repo: r.getValue(),
        num: i.getValue(),
        body,
      }),
    createComment: async (_r: unknown, _i: unknown, body: string) =>
      void postedComments.push(body),
    create: async (r: vo.TrackerScopeVo, inp: { title: vo.TitleVo }) => {
      const next = ++seq;
      createdIssues.push({ repo: r.getValue(), title: inp.title.getValue() });
      return {
        id: new vo.CountVo(next),
        nodeId: new vo.TextVo(`N_${next}`),
        issueNumber: new vo.IssueNumber(next),
        htmlUrl: new vo.TextVo(`https://e/${next}`),
      };
    },
    linkSubIssue: async (
      r: vo.RepositorySlug,
      i: {
        parentIssueNumber: vo.IssueNumber;
        childIssueNumber: vo.IssueNumber;
        childRepository?: vo.RepositorySlug;
      },
    ) =>
      void linkedSubIssues.push({
        repo: r.getValue(),
        parent: i.parentIssueNumber.getValue(),
        child: i.childIssueNumber.getValue(),
        childRepository: i.childRepository?.getValue(),
      }),
  });
  c.rebind(DI_TYPES.ClaudeRepository).toConstantValue({
    extractJson: <T>(s: string) => JSON.parse(s) as T,
    runJson: async <T>() => opts.claudeOut as T,
    runAgent: async () => {},
  });

  const cfg = c.get<IConfigLogic>(DI_TYPES.ConfigLogic).normalizeConfig({
    language: "ja",
    board: { owner: "mamepon-developers", projectNumber: 1 },
    ...(opts.rawConfig ?? {}),
  });
  const issue: IssueContextDto = {
    repository: new vo.RepositorySlug(PARENT_REPO),
    issueNumber: new vo.IssueNumber(300),
    state: vo.ItemStateVo.Open,
    title: new vo.TextVo("feat: unified group decomposition"),
    body: new vo.BodyVo("## 1. 概要\n同一リポジトリ内で分割する要件"),
    labels: [new vo.LabelName("AI"), new vo.LabelName(opts.statusLabel)],
    status: opts.kanbanStatus,
    impact: null,
    severity: null,
  };

  return {
    execute: () =>
      c.get<IDecomposeProjectHandler>(DI_TYPES.DecomposeProjectHandler).handle(
        createDecomposeProjectContext({
          issue,
          defaultBranch: new vo.BranchName("develop"),
          config: cfg,
          triggerLabel: opts.statusLabel,
          ...(opts.childRepositories
            ? { childRepositories: opts.childRepositories }
            : {}),
        }),
      ),
    createdIssues,
    updatedBodies,
    addedLabels,
    syncedLabels,
    syncedVersions,
    linkedSubIssues,
    createdBranches,
    postedComments,
  };
}

describe("Issue #1285: status:projectgroup の分解仕様を status:taskgroup と同一にする（一括切替）", () => {
  const kanban = new KanbanLogic();
  const logic = new ProjectLogic(
    new BranchLogic(),
    kanban,
    new RiskLogic(kanban),
  );

  it("ProjectLogic: status:projectgroup と status:taskgroup の適格性判定・分解先解決が完全に同一結果になる", () => {
    for (const label of ["status:projectgroup", "status:taskgroup"] as const) {
      const okRes = logic.evaluateDecompositionEligibility({
        issueState: "open",
        currentLabels: ["AI", label],
        triggerLabel: label,
        hasParent: false,
        existingSubIssueCount: 0,
      });
      assert.deepEqual(okRes, {
        eligible: true,
        skipWithoutEscalation: false,
        reason: "Eligible for decomposition.",
      });
    }

    const targets = logic.resolveGroupDecompositionTargets({
      tasks: [
        { target_repository: null },
        { target_repository: PARENT_REPO },
        { target_repository: CHILD_REPO },
        { target_repository: "someone/unregistered" },
      ],
      parentRepository: PARENT_REPO,
      configuredChildren: [CHILD_REPO],
    });
    assert.deepEqual(targets, [
      { repository: PARENT_REPO, unregistered: false, requested: null },
      { repository: PARENT_REPO, unregistered: false, requested: null },
      { repository: PARENT_REPO, unregistered: false, requested: null },
      {
        repository: PARENT_REPO,
        unregistered: true,
        requested: "someone/unregistered",
      },
    ]);
  });

  it("DecomposeProjectHandler: 同一設定下で status:projectgroup と status:taskgroup の分解結果（子 Issue・仕様本文・統合ブランチ・親本文）が同一になる", async () => {
    const sampleOut = {
      needs_human_decision: false,
      decomposition_summary: "2 ステップで段階実装する",
      version_bump: "minor",
      tasks: [
        {
          title: "feat(logic): 純粋ロジックの追加",
          ai_eligible: true,
          impact: "Low",
          severity: "Low",
          version_bump: "minor",
          overview: "純粋ロジックを追加する",
          investigation: "`src/logic/implement/ProjectLogic.ts`",
          acceptance_criteria: "- [ ] 単体テストが通る",
          test_plan: "- `pnpm test`",
          risk_rationale: "- 2 ファイル・50 行",
          depends_on: [],
        },
        {
          title: "feat(handler): ハンドラーの接続",
          ai_eligible: true,
          impact: "Medium",
          severity: "Low",
          version_bump: "minor",
          overview: "ハンドラーを接続する",
          investigation: "`src/handler/implement/DecomposeProjectHandler.ts`",
          acceptance_criteria: "- [ ] 分解が成功する",
          test_plan: "- `pnpm test`",
          risk_rationale: "- 2 ファイル・60 行",
          depends_on: [1],
        },
      ],
    };

    const pg = runDecomposerForStatus({
      statusLabel: "status:projectgroup",
      kanbanStatus: vo.KanbanStatus.ProjectGroup,
      claudeOut: sampleOut,
    });
    const tg = runDecomposerForStatus({
      statusLabel: "status:taskgroup",
      kanbanStatus: vo.KanbanStatus.TaskGroup,
      claudeOut: sampleOut,
    });

    const [pgRes, tgRes] = await Promise.all([pg.execute(), tg.execute()]);
    assert.ok(pgRes.success && tgRes.success);
    assert.equal(pgRes.data?.outcome.getValue(), "decomposed");
    assert.equal(tgRes.data?.outcome.getValue(), "decomposed");
    assert.deepEqual(
      pgRes.data?.createdChildNumbers.map((n) => n.getValue()),
      tgRes.data?.createdChildNumbers.map((n) => n.getValue()),
    );
    assert.equal(
      pgRes.data?.integrationBranch?.getValue(),
      tgRes.data?.integrationBranch?.getValue(),
    );
    assert.deepEqual(pg.createdIssues, tg.createdIssues);
    assert.deepEqual(pg.createdBranches, tg.createdBranches);
    assert.deepEqual(pg.updatedBodies, tg.updatedBodies);
    assert.deepEqual(pg.addedLabels, tg.addedLabels);
    assert.deepEqual(pg.linkedSubIssues, tg.linkedSubIssues);
    assert.deepEqual(pg.syncedVersions, tg.syncedVersions);
    assert.deepEqual(pg.postedComments, tg.postedComments);
    // 子 Issue のラベル同期結果も完全に一致する（親 Issue 先頭 1 件のみ自身の status: projectgroup vs taskgroup を維持）
    assert.deepEqual(pg.syncedLabels.slice(1), tg.syncedLabels.slice(1));
    assert.equal(pg.syncedLabels[0]?.status, "projectgroup");
    assert.equal(tg.syncedLabels[0]?.status, "taskgroup");
  });

  it("旧仕様（子 Project / 他 Repo TaskGroup への分解）の経路が status:projectgroup から一切呼ばれない", async () => {
    const parentRepoRun = runDecomposerForStatus({
      statusLabel: "status:projectgroup",
      kanbanStatus: vo.KanbanStatus.ProjectGroup,
      rawConfig: {
        repositories: {
          role: "parent",
          children: [{ slug: CHILD_REPO, role: "engine" }],
        },
      },
      childRepositories: [CHILD_REPO],
      claudeOut: {
        needs_human_decision: false,
        decomposition_summary: "親 Repo 内で完結して分割",
        version_bump: "major",
        tasks: [
          {
            title: "feat: task A",
            target_repository: CHILD_REPO,
            ai_eligible: true,
            impact: "Low",
            severity: "Low",
            version_bump: "major",
            overview: "タスク A",
            acceptance_criteria: "- [ ] 条件 A",
            depends_on: [],
          },
          {
            title: "feat: task B",
            target_repository: CHILD_REPO,
            ai_eligible: true,
            impact: "Low",
            severity: "Low",
            version_bump: "minor",
            overview: "タスク B",
            acceptance_criteria: "- [ ] 条件 B",
            depends_on: [1],
          },
        ],
      },
    });

    const res = await parentRepoRun.execute();
    assert.ok(res.success && res.data);
    assert.equal(res.data.outcome.getValue(), "decomposed");
    // 全タスクが他 Repo ではなく同一 Repo (PARENT_REPO) 内に起票され、統合ブランチも必ず作成される
    assert.deepEqual(
      parentRepoRun.createdIssues.map((c) => c.repo),
      [PARENT_REPO, PARENT_REPO],
    );
    assert.equal(res.data.integrationBranch?.getValue(), "ai/project-300");
    assert.deepEqual(parentRepoRun.createdBranches, [
      { repo: PARENT_REPO, branch: "ai/project-300", base: "develop" },
    ]);
    // Cross-Repo Sub-issue 紐付け（childRepository 指定）や他 Repo ボード同期が一切呼ばれない
    for (const link of parentRepoRun.linkedSubIssues) {
      assert.equal(link.repo, PARENT_REPO);
      assert.equal(link.childRepository, undefined);
    }
    for (const bodyEntry of parentRepoRun.updatedBodies.filter(
      (b) => b.num !== 300,
    )) {
      assert.equal(bodyEntry.repo, PARENT_REPO);
      assert.ok(
        bodyEntry.body.includes(SPEC_MARKER),
        "同一 Repo Task サブ Issue 用の仕様マーカーが含まれること",
      );
      assert.doesNotMatch(
        bodyEntry.body,
        /詳細仕様は本リポジトリの `write-spec` で策定します/,
      );
    }
    for (const sync of parentRepoRun.syncedLabels) {
      assert.equal(sync.repo, PARENT_REPO);
      assert.equal(sync.projectNumber, 1);
    }
    const parentBody =
      parentRepoRun.updatedBodies.find((b) => b.num === 300)?.body ?? "";
    assert.ok(parentBody.includes(DECOMPOSED_MARKER));
    assert.doesNotMatch(parentBody, new RegExp(`${CHILD_REPO}#`));
    assert.match(parentBody, /1\. #801 feat: task A/);
    assert.match(parentBody, /2\. #802 feat: task B.*前提: #801/);
  });

  it("prompts/project-decomposer.md と reusable-project-decomposer.yml が status:projectgroup / status:taskgroup 共通の同一 Repo 分解仕様になっている", () => {
    const prompt = readFileSync(
      join(REPO_ROOT, "prompts", "project-decomposer.md"),
      "utf8",
    );
    assert.ok(prompt.includes("status:taskgroup"));
    assert.ok(prompt.includes("status:projectgroup"));
    assert.ok(
      prompt.includes(
        "すべての子タスクを本リポジトリ（対象リポジトリ自身）内の Task サブ Issue として分割",
      ),
    );
    assert.doesNotMatch(prompt, /"target_repository"\s*:/);

    const wfRaw = readFileSync(
      join(
        REPO_ROOT,
        ".github",
        "workflows",
        "reusable-project-decomposer.yml",
      ),
      "utf8",
    );
    const doc = parseWorkflowYaml(wfRaw) as YamlObject;
    const inputs = ((doc.on as YamlObject)?.workflow_call as YamlObject)
      ?.inputs as YamlObject;
    assert.ok(inputs?.["trigger-label"]);
    const steps = ((
      (doc.jobs as YamlObject)?.["decompose-project"] as YamlObject
    )?.steps ?? []) as Array<{ uses?: string; with?: Record<string, string> }>;
    const runStage = steps.find(
      (s) => s.uses === "./.toheros/.github/actions/run-stage",
    );
    assert.equal(runStage?.with?.stage, "decompose-project");
    assert.ok(runStage?.with?.["trigger-label"]);
  });
});
