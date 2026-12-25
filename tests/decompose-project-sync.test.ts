import "reflect-metadata";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import {
  LABEL_STATUS_SYNC,
  PROJECT_SYNCED_MARKER,
  SPEC_GENERATED_MARKER,
} from "../core/entities/constants/index.ts";
import {
  type ClaudeInvocationRequestDto,
  type IssueContextDto,
  parseProjectSyncOutput,
} from "../core/entities/dto/index.ts";
import * as vo from "../core/entities/vo/index.ts";
import { DI_TYPES } from "../src/DITypes.ts";
import { createContainer } from "../src/di.config.ts";
import type { IDecomposeProjectHandler } from "../src/handler/interfaces/IDecomposeProjectHandler.ts";
import { DecompositionLogic } from "../src/logic/implement/DecompositionLogic.ts";
import { KanbanLogic } from "../src/logic/implement/KanbanLogic.ts";
import { RiskLogic } from "../src/logic/implement/RiskLogic.ts";
import type { IConfigLogic } from "../src/logic/interfaces/IConfigLogic.ts";

const REPO_ROOT = join(import.meta.dirname, "..");
const PARENT_REPO = "mamepon-developers/project";
const CHILD_A = "mamepon-developers/child-a";
const CHILD_B = "mamepon-developers/child-b";
const CHILD_C = "mamepon-developers/child-c";

function buildSyncHarness(opts: {
  children: readonly string[];
  parentLabels?: readonly string[];
  initialParentBody?: string;
  initialSubIssues?: IssueContextDto[];
  claudeResponses: readonly unknown[];
  language?: string;
  humanComments?: readonly string[];
}) {
  const c = createContainer({});
  const state = {
    parentBody: opts.initialParentBody ?? "## 統合要件\nA と B を更新する",
    parentLabels: [...(opts.parentLabels ?? [LABEL_STATUS_SYNC])],
    subIssues: [...(opts.initialSubIssues ?? [])],
    claudeCalls: 0,
    requests: [] as ClaudeInvocationRequestDto[],
    seq: 900,
  };
  const createdIssues: Array<{
      repo: string;
      num: number;
      title: string;
      body: string;
      labels: string[];
    }> = [],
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
    createdBranches: string[] = [],
    comments: string[] = [];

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
    }) => {
      syncedLabels.push({
        repo: i.repository.getValue(),
        num: i.issueNumber.getValue(),
        status: i.status?.getValue(),
        impact: i.impact?.getValue(),
        severity: i.severity?.getValue(),
        projectNumber: i.board?.projectNumber?.getValue() ?? null,
      });
      if (
        i.repository.getValue() === PARENT_REPO &&
        i.issueNumber.getValue() === 17 &&
        i.status
      ) {
        state.parentLabels = state.parentLabels
          .filter((l) => !l.startsWith("status:"))
          .concat(`status:${i.status.getValue()}`);
      }
    },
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
    listLabels: async () => state.parentLabels.map((l) => new vo.LabelName(l)),
    removeLabel: async () => {},
  });
  c.rebind(DI_TYPES.ClientPullRequestApi).toConstantValue({
    listTags: async () => [],
    branchExists: async () => false,
    createBranchFromBase: async (_r: vo.RepositorySlug, b: vo.BranchName) => {
      createdBranches.push(b.getValue());
      return vo.BranchCreateResultVo.Created;
    },
  });
  c.rebind(DI_TYPES.ClientIssueApi).toConstantValue({
    updateBody: async (
      r: vo.TrackerScopeVo,
      i: vo.IssueNumber,
      body: string,
    ) => {
      if (r.getValue() === PARENT_REPO && i.getValue() === 17) {
        state.parentBody = body;
      }
    },
    createComment: async (_r: unknown, _i: unknown, body: string) =>
      void comments.push(body),
    create: async (
      r: vo.TrackerScopeVo,
      inp: {
        title: vo.TitleVo;
        body: vo.BodyVo;
        labels: readonly vo.LabelName[];
      },
    ) => {
      const next = ++state.seq;
      createdIssues.push({
        repo: r.getValue(),
        num: next,
        title: inp.title.getValue(),
        body: inp.body.getValue(),
        labels: inp.labels.map((l) => l.getValue()),
      });
      return {
        id: new vo.CountVo(next),
        nodeId: new vo.TextVo(`N_${next}`),
        issueNumber: new vo.IssueNumber(next),
        htmlUrl: new vo.TextVo(
          `https://github.com/${r.getValue()}/issues/${next}`,
        ),
      };
    },
    linkSubIssue: async (
      r: vo.TrackerScopeVo,
      i: {
        parentIssueNumber: vo.IssueNumber;
        childIssueNumber: vo.IssueNumber;
        childRepository?: vo.RepositorySlug;
      },
    ) => {
      linkedSubIssues.push({
        repo: r.getValue(),
        parent: i.parentIssueNumber.getValue(),
        child: i.childIssueNumber.getValue(),
        childRepository: i.childRepository?.getValue(),
      });
      const created = createdIssues.find(
        (cItem) => cItem.num === i.childIssueNumber.getValue(),
      );
      state.subIssues.push({
        repository: i.childRepository ?? new vo.RepositorySlug(r.getValue()),
        issueNumber: i.childIssueNumber,
        state: vo.ItemStateVo.Open,
        title: new vo.TextVo(created?.title ?? "synced child"),
        body: new vo.BodyVo(created?.body ?? ""),
        labels: [new vo.LabelName("status:backlog")],
        status: vo.KanbanStatus.Backlog,
        impact: null,
        severity: null,
      });
    },
  });
  c.rebind(DI_TYPES.ClaudeRepository).toConstantValue({
    extractJson: <T>(s: string) => JSON.parse(s) as T,
    runJson: async <T>(request: ClaudeInvocationRequestDto) => {
      state.requests.push(request);
      const idx = Math.min(
        state.claudeCalls,
        Math.max(0, opts.claudeResponses.length - 1),
      );
      state.claudeCalls += 1;
      return opts.claudeResponses[idx] as T;
    },
    runAgent: async () => {},
  });

  const cfg = c.get<IConfigLogic>(DI_TYPES.ConfigLogic).normalizeConfig({
    language: opts.language ?? "ja",
    board: { owner: "mamepon-developers", projectNumber: 1 },
    ...(opts.children.length > 0
      ? {
          repositories: {
            role: "parent",
            children: opts.children.map((slug) => ({ slug })),
          },
        }
      : {}),
  });

  const buildParentDto = (): IssueContextDto => ({
    repository: new vo.RepositorySlug(PARENT_REPO),
    issueNumber: new vo.IssueNumber(17),
    state: vo.ItemStateVo.Open,
    title: new vo.TextVo("project: sync feature across child repos"),
    body: new vo.BodyVo(state.parentBody),
    labels: state.parentLabels.map((l) => new vo.LabelName(l)),
    status: null,
    impact: null,
    severity: null,
  });

  return {
    state,
    createdIssues,
    addedLabels,
    syncedLabels,
    syncedVersions,
    linkedSubIssues,
    createdBranches,
    comments,
    run: (triggerLabel = LABEL_STATUS_SYNC) =>
      c.get<IDecomposeProjectHandler>(DI_TYPES.DecomposeProjectHandler).handle({
        issue: buildParentDto(),
        issueNodeId: "I_PARENT_17",
        defaultBranch: new vo.BranchName("main"),
        config: cfg,
        triggerLabel,
        issueComments: (opts.humanComments ?? []).map((body, i) => ({
          id: new vo.CountVo(i + 1),
          body: new vo.BodyVo(body),
        })),
        existingSubIssueCount: state.subIssues.length,
        existingSubIssues: [...state.subIssues],
        reloadParentBody: async () => state.parentBody,
        reloadLatestState: async () => ({
          issue: buildParentDto(),
          issueNodeId: new vo.TextVo("I_PARENT_17"),
          issueEvents: [],
          hasParent: new vo.FlagVo(false),
          existingSubIssueCount: new vo.CountVo(state.subIssues.length),
          existingSubIssues: [...state.subIssues],
          parentInDifferentRepository: new vo.FlagVo(false),
        }),
      }),
  };
}

describe("Issue #1286: status:sync で影響のある子 Repo へ 1Repo1Issue を冪等に発行する", () => {
  const kanban = new KanbanLogic();
  const risk = new RiskLogic(kanban);
  const logic = new DecompositionLogic(kanban, risk);

  it("status:sync を持つ親 Issue は AI ラベルの有無を問わず起動し、影響 Repo N 件に各 1 件ずつ（AI ラベルなし・相互参照あり）発行する", async () => {
    const h = buildSyncHarness({
      children: [CHILD_A, CHILD_B, CHILD_C],
      // AI ラベルを付与していない親 Issue
      parentLabels: [LABEL_STATUS_SYNC],
      claudeResponses: [
        {
          needs_human_decision: false,
          sync_summary: "child-a と child-b の 2 リポジトリに影響あり",
          version_bump: "minor",
          targets: [
            {
              target_repository: CHILD_A,
              title: "feat(api): child-a の対応",
              impact: "Medium",
              severity: "Low",
              version_bump: "minor",
              overview: "child-a で必要な API 更新",
              acceptance_criteria: "- [ ] API 契約を満たす",
            },
            {
              target_repository: CHILD_B,
              title: "feat(web): child-b の対応",
              impact: "Low",
              severity: "Low",
              version_bump: "patch",
              overview: "child-b で必要な画面更新",
              acceptance_criteria: "- [ ] 画面表示が整合する",
            },
          ],
        },
      ],
    });

    const res = await h.run();
    assert.ok(res.success && res.data);
    assert.equal(res.data.outcome.getValue(), "decomposed");
    assert.equal(res.data.integrationBranch, null);
    assert.deepEqual(h.createdBranches, []);
    // 影響 Repo 2 件に対して各 1 件、合計 2 件のみ発行される（影響のない child-c には発行されない）
    assert.deepEqual(
      h.createdIssues.map((i) => i.repo),
      [CHILD_A, CHILD_B],
    );
    // 発行する子 Issue に AI ラベルを一切付与しない
    for (const created of h.createdIssues) {
      assert.equal(created.labels.includes("AI"), false);
      assert.equal(created.body.includes(SPEC_GENERATED_MARKER), false);
      // 子 -> 親 の相互参照（マーカー ID とリンク）が含まれる
      assert.ok(
        created.body.includes(`<!-- ai-sync-parent: ${PARENT_REPO}#17 -->`),
      );
      assert.ok(created.body.includes(`${PARENT_REPO}#17`));
    }
    assert.equal(
      h.addedLabels.some((a) => a.labels.includes("AI")),
      false,
    );
    // Cross-Repo Sub-issue 紐付けが行われ、親本文にも子 Issue への相互参照リンクとマーカーが記録される
    assert.deepEqual(h.linkedSubIssues, [
      {
        repo: PARENT_REPO,
        parent: 17,
        child: 901,
        childRepository: CHILD_A,
      },
      {
        repo: PARENT_REPO,
        parent: 17,
        child: 902,
        childRepository: CHILD_B,
      },
    ]);
    assert.ok(h.state.parentBody.includes(PROJECT_SYNCED_MARKER));
    assert.ok(
      h.state.parentBody.includes(`<!-- ai-sync-child: ${CHILD_A}#901 -->`),
    );
    assert.ok(
      h.state.parentBody.includes(`<!-- ai-sync-child: ${CHILD_B}#902 -->`),
    );
  });

  it("同一 Repo に対する複数要素や未登録 Repo が応答に含まれても、登録済み子 Repo ごとに 1 つの Issue に集約し未登録 Repo へは発行しない", async () => {
    const h = buildSyncHarness({
      children: [CHILD_A, CHILD_B],
      parentLabels: ["AI", LABEL_STATUS_SYNC],
      claudeResponses: [
        {
          needs_human_decision: false,
          sync_summary: "child-a に集約",
          version_bump: "minor",
          targets: [
            {
              target_repository: CHILD_A,
              title: "feat: child-a 統合要件",
              impact: "Low",
              severity: "Low",
              version_bump: "patch",
              overview: "要件パート1",
              acceptance_criteria: "- [ ] 観点1",
            },
            {
              target_repository: CHILD_A,
              title: "feat: child-a 追加パート",
              impact: "Medium",
              severity: "Low",
              version_bump: "minor",
              overview: "要件パート2",
              acceptance_criteria: "- [ ] 観点2",
            },
            { target_repository: CHILD_B, title: "feat: child-b" },
            {
              target_repository: "unregistered-org/unknown-repo",
              title: "feat: 未登録 Repo 宛て",
              impact: "Low",
              severity: "Low",
              version_bump: "patch",
              overview: "発行されてはならない",
              acceptance_criteria: "- [ ] 除外される",
            },
            {
              target_repository: PARENT_REPO,
              title: "feat: 親自身宛て",
              impact: "Low",
              severity: "Low",
              version_bump: "patch",
              overview: "親自身にも発行しない",
              acceptance_criteria: "- [ ] 除外される",
            },
          ],
        },
      ],
    });

    const res = await h.run();
    assert.ok(res.success && res.data);
    assert.equal(res.data.outcome.getValue(), "decomposed");
    assert.deepEqual(
      h.createdIssues.map((i) => i.repo),
      [CHILD_A, CHILD_B],
    );
    assert.ok(h.createdIssues[0]?.body.includes("要件パート1"));
    assert.ok(h.createdIssues[0]?.body.includes("要件パート2"));
    assert.ok(h.createdIssues[0]?.body.includes("- [ ] 観点1"));
    assert.ok(h.createdIssues[0]?.body.includes("- [ ] 観点2"));
    assert.match(h.comments[0] ?? "", /unregistered-org\/unknown-repo/);
  });

  it("同じ親 Issue で再実行しても既発行の Issue（Sub-issue または本文マーカー）を検出して重複発行しない（冪等）", async () => {
    // ケース1: Sub-issues / 本文マーカーのある状態で同じ影響 Repo (A, B) に対して再実行しても 0 件（重複なし）
    const h = buildSyncHarness({
      children: [CHILD_A, CHILD_B, CHILD_C],
      claudeResponses: [
        {
          needs_human_decision: false,
          targets: [
            {
              target_repository: CHILD_A,
              title: "feat: A",
              overview: "A",
              acceptance_criteria: "- [ ] A",
            },
            {
              target_repository: CHILD_B,
              title: "feat: B",
              overview: "B",
              acceptance_criteria: "- [ ] B",
            },
          ],
        },
        {
          needs_human_decision: false,
          targets: [
            {
              target_repository: CHILD_A,
              title: "feat: A duplicate",
              overview: "A",
              acceptance_criteria: "- [ ] A",
            },
            {
              target_repository: CHILD_B,
              title: "feat: B duplicate",
              overview: "B",
              acceptance_criteria: "- [ ] B",
            },
          ],
        },
      ],
    });

    const first = await h.run();
    assert.ok(first.success && first.data?.outcome.getValue() === "decomposed");
    assert.equal(h.createdIssues.length, 2);

    // 2 回目実行（Sub-issues が空でも本文マーカーだけでも検出できることも検証するため subIssues を一旦空にして再実行）
    h.state.subIssues = [];
    const second = await h.run();
    assert.ok(second.success && second.data?.outcome.getValue() === "skipped");
    assert.equal(h.createdIssues.length, 2, "重複発行されないこと");

    // ケース2: 全設定 children が既に発行済みなら Claude すら呼ばずにスキップする
    const hAllDone = buildSyncHarness({
      children: [CHILD_A],
      initialParentBody: `要件\n\n---\n\n${PROJECT_SYNCED_MARKER}\n1. ${CHILD_A}#555 既存 <!-- ai-sync-child: ${CHILD_A}#555 -->`,
      claudeResponses: [],
    });
    const skippedAll = await hAllDone.run();
    assert.ok(
      skippedAll.success && skippedAll.data?.outcome.getValue() === "skipped",
    );
    assert.equal(hAllDone.state.claudeCalls, 0);
    assert.equal(hAllDone.createdIssues.length, 0);
  });

  it("repositories.children が空、または影響 Repo が 0 件の場合、Issue を発行せず親 Issue に理由をコメントして status:wait に遷移する", async () => {
    // 1. repositories.children が空
    const hEmpty = buildSyncHarness({
      children: [],
      claudeResponses: [],
    });
    const rEmpty = await hEmpty.run();
    assert.ok(
      rEmpty.success && rEmpty.data?.outcome.getValue() === "escalated_wait",
    );
    assert.equal(hEmpty.state.claudeCalls, 0);
    assert.equal(hEmpty.createdIssues.length, 0);
    assert.ok(
      hEmpty.syncedLabels.some(
        (s) => s.repo === PARENT_REPO && s.num === 17 && s.status === "wait",
      ),
    );
    assert.match(hEmpty.comments[0] ?? "", /repositories\.children/);

    // 2. 影響 Repo が 0 件
    const hZero = buildSyncHarness({
      children: [CHILD_A, CHILD_B],
      claudeResponses: [
        {
          needs_human_decision: false,
          sync_summary:
            "親ドキュメントのみの変更で子リポジトリへの影響はありません。",
          targets: [],
        },
      ],
    });
    const rZero = await hZero.run();
    assert.ok(
      rZero.success && rZero.data?.outcome.getValue() === "escalated_wait",
    );
    assert.equal(hZero.createdIssues.length, 0);
    assert.ok(
      hZero.syncedLabels.some(
        (s) => s.repo === PARENT_REPO && s.num === 17 && s.status === "wait",
      ),
    );
    assert.match(hZero.comments[0] ?? "", /子リポジトリへの影響はありません/);
  });

  it("parseProjectSyncOutput・spec-writer 除外・caller project-decomposer.yml トリガーが status:sync 仕様と整合している", () => {
    const parsed = parseProjectSyncOutput({
      needs_human_decision: false,
      sync_summary: "ok",
      version_bump: "minor",
      targets: [{ target_repository: CHILD_A, title: "feat: sync A" }],
    });
    assert.equal(parsed.success, true);
    assert.equal(
      parseProjectSyncOutput({
        targets: [{ target_repository: "invalid-slug", title: "x" }],
      }).success,
      false,
    );

    // spec-writer の適格性判定は status:sync 付き親 Issue を除外する
    const specElig = risk.evaluateSpecWriteEligibility({
      eventAction: "labeled",
      issueState: vo.ItemStateVo.Open,
      issueBody: new vo.BodyVo(""),
      currentLabels: [
        new vo.LabelName("AI"),
        new vo.LabelName(LABEL_STATUS_SYNC),
      ],
    });
    assert.equal(specElig.eligible, false);
    assert.equal(
      logic.resolveDecompositionMode({
        currentLabels: [
          new vo.LabelName("status:backlog"),
          new vo.LabelName(LABEL_STATUS_SYNC),
        ],
        triggerLabel: new vo.LabelName(LABEL_STATUS_SYNC),
      }),
      "sync",
    );

    for (const base of [
      join(REPO_ROOT, ".github", "workflows"),
      join(
        REPO_ROOT,
        "templates",
        "caller-repo",
        "child",
        ".github",
        "workflows",
      ),
      join(
        REPO_ROOT,
        "templates",
        "caller-repo",
        "parent",
        ".github",
        "workflows",
      ),
    ]) {
      const pd = readFileSync(
        join(base, "issue-decompose-project.yml"),
        "utf8",
      );
      assert.ok(pd.includes("github.event.label.name == 'status:sync'"));
    }

    for (const base of [
      join(REPO_ROOT, ".github", "workflows"),
      join(
        REPO_ROOT,
        "templates",
        "caller-repo",
        "shared",
        ".github",
        "workflows",
      ),
    ]) {
      const sw = readFileSync(join(base, "issue-write-spec.yml"), "utf8");
      assert.ok(
        sw.includes(
          "!contains(github.event.issue.labels.*.name, 'status:sync')",
        ),
      );
    }
  });
});

describe("Issue #1347: status:sync の子 Issue 本文に親のリスク評価とバージョン影響度を表示する", () => {
  const response = {
    needs_human_decision: false,
    version_bump: "patch",
    targets: [CHILD_A, CHILD_B].map((repo) => ({
      target_repository: repo,
      title: `feat: ${repo}`,
      impact: "Low",
      severity: "Medium",
      version_bump: "patch",
      overview: `${repo} の概要`,
      acceptance_criteria: `- [ ] ${repo} の観点`,
    })),
  };
  const count = (body: string, needle: string): number =>
    body.split(needle).length - 1;
  const assertAssessment = (
    body: string,
    impact: string,
    severity: string,
    version: string,
  ): void => {
    assert.equal(count(body, `| **${impact}** | **${severity}** |`), 1);
    assert.equal(count(body, `(SemVer)**: \`${version}\``), 1);
  };

  for (const bump of ["patch", "minor", "major"]) {
    it(`全子 Issue に親の値（version:${bump}）を表示し、子のラベルは AI 判定値のままにする`, async () => {
      const h = buildSyncHarness({
        children: [CHILD_A, CHILD_B],
        parentLabels: [
          LABEL_STATUS_SYNC,
          "impact:high",
          "severity:medium",
          `version:${bump}`,
        ],
        claudeResponses: [response],
      });
      await h.run();

      assert.equal(h.createdIssues.length, 2);
      for (const { repo, body } of h.createdIssues) {
        assertAssessment(body, "High", "Medium", `version:${bump}`);
        assert.ok(body.includes("| 初期 Impact | 初期 Severity |"));
        assert.ok(body.includes("`status:ready`"));
        assert.ok(body.includes(`<!-- ai-sync-parent: ${PARENT_REPO}#17 -->`));
        assert.ok(body.includes(`${repo} の概要`));
        assert.ok(body.includes(`- [ ] ${repo} の観点`));
        assert.equal(body.includes(SPEC_GENERATED_MARKER), false);
      }
      for (const label of h.syncedLabels.filter(
        (l) => l.repo !== PARENT_REPO,
      )) {
        assert.equal(label.impact, "Low");
        assert.equal(label.severity, "Medium");
      }
      assert.equal(h.state.claudeCalls, 2);
    });
  }

  it("親本文の評価表を引き継ぎ、再実行しても子 Issue と表示は増えない", async () => {
    const h = buildSyncHarness({
      children: [CHILD_A, CHILD_B, CHILD_C],
      initialParentBody:
        "| 初期 Impact | 初期 Severity |\n| :---: | :---: |\n| **Medium** | **Low** |",
      claudeResponses: [response],
    });
    await h.run();
    await h.run();

    assert.equal(h.createdIssues.length, 2);
    for (const { body } of h.createdIssues) {
      assertAssessment(body, "Medium", "Low", "-");
    }
  });

  it("親に値がなければ - を表示し、language が en なら英語で表示する", async () => {
    const h = buildSyncHarness({
      children: [CHILD_A, CHILD_B],
      language: "en",
      claudeResponses: [response],
    });
    const res = await h.run();

    assert.ok(res.success);
    assert.equal(h.createdIssues.length, 2);
    for (const { body } of h.createdIssues) {
      assertAssessment(body, "-", "-", "-");
      assert.ok(body.includes("| Initial Impact | Initial Severity |"));
      assert.ok(body.includes("Review and edit the specification"));
    }
  });
});

describe("Issue #1387: 起票先が 1 つの場合は親 Issue の内容をそのまま起票する", () => {
  const PARENT_BODY =
    "<!-- ai-spec-generated -->\n## 概要\n\n`<!-- ai-sync-parent: ... -->` を維持する。\n\n## 詳細\n\n- 項目";
  const COPIED =
    "## 概要\n\n`<!-- ai-sync-parent: ... -->` を維持する。\n\n## 詳細\n\n- 項目";
  const LABELS = [
    LABEL_STATUS_SYNC,
    "impact:medium",
    "severity:high",
    "version:major",
  ];
  const impact = (...repos: string[]) => ({
    needs_human_decision: false,
    sync_summary: "判定結果",
    targets: repos.map((repo) => ({
      target_repository: repo,
      title: `feat: ${repo}`,
    })),
  });
  const supplement = { supplement: "- 上限は 10 件" };
  const models = (requests: readonly ClaudeInvocationRequestDto[]) =>
    requests.map((r) => [
      r.promptFileName?.getValue() ?? "inline",
      r.model?.getValue(),
    ]);
  const assertVerbatim = (
    h: ReturnType<typeof buildSyncHarness>,
    repo: string,
  ): string => {
    assert.equal(h.createdIssues.length, 1);
    const [created] = h.createdIssues;
    assert.equal(created?.repo, repo);
    assert.equal(created?.title, "project: sync feature across child repos");
    assert.deepEqual(created?.labels, []);
    const body = created?.body ?? "";
    assert.ok(body.startsWith(`<!-- ai-sync-parent: ${PARENT_REPO}#17 -->`));
    assert.ok(body.includes(`\n\n${COPIED}\n\n## 親 Issue\n\n`));
    assert.equal(body.includes(SPEC_GENERATED_MARKER), false);
    return body;
  };

  it("登録 1 件・コメントなしは LLM を呼ばず、本文と親の評価を引き継いで 1 件だけ起票し、再実行しても増えない", async () => {
    const h = buildSyncHarness({
      children: [CHILD_A],
      parentLabels: LABELS,
      initialParentBody: PARENT_BODY,
      claudeResponses: [],
    });
    const first = await h.run();
    assert.ok(first.success && first.data);
    assert.equal(first.data.outcome.getValue(), "decomposed");
    const body = assertVerbatim(h, CHILD_A);
    assert.ok(body.includes("| **Medium** | **High** |"));
    assert.equal(body.includes("## 補足"), false);
    const child = h.syncedLabels.find((l) => l.repo === CHILD_A);
    assert.deepEqual(
      [child?.status, child?.impact, child?.severity],
      ["backlog", "Medium", "High"],
    );
    assert.deepEqual(h.syncedVersions, [
      { repo: CHILD_A, num: 901, bump: "major" },
    ]);
    assert.equal(h.linkedSubIssues[0]?.childRepository, CHILD_A);
    assert.ok(
      h.state.parentBody.includes(`<!-- ai-sync-child: ${CHILD_A}#901 -->`),
    );

    const second = await h.run();
    assert.ok(second.success && second.data);
    assert.equal(second.data.outcome.getValue(), "skipped");
    assert.equal(h.createdIssues.length, 1);
    assert.equal(h.state.claudeCalls, 0);
  });

  it("本文に評価表があれば表示を重ねず、親に評価がなければ子にラベル値を付けない", async () => {
    const table =
      "| 初期 Impact | 初期 Severity |\n| :---: | :---: |\n| **Low** | **Low** |";
    const withTable = buildSyncHarness({
      children: [CHILD_A],
      initialParentBody: table,
      claudeResponses: [],
    });
    await withTable.run();
    const body = withTable.createdIssues[0]?.body ?? "";
    assert.equal(body.split("| **Low** | **Low** |").length, 2);

    const bare = buildSyncHarness({
      children: [CHILD_A],
      claudeResponses: [],
    });
    await bare.run();
    const child = bare.syncedLabels.find((l) => l.repo === CHILD_A);
    assert.deepEqual([child?.impact, child?.severity], [undefined, undefined]);
    assert.deepEqual(bare.syncedVersions, []);
  });

  it("登録 1 件でコメントがあれば Haiku で整理した内容だけを「補足」に追記する", async () => {
    const h = buildSyncHarness({
      children: [CHILD_A],
      initialParentBody: PARENT_BODY,
      humanComments: ["上限は 10 件にしてください"],
      claudeResponses: [supplement],
    });
    await h.run();

    assert.deepEqual(models(h.state.requests), [["inline", "haiku"]]);
    const body = assertVerbatim(h, CHILD_A);
    assert.ok(body.endsWith("## 補足\n\n- 上限は 10 件"));
  });

  it("登録 2 件以上で影響先が 1 つなら Haiku の判定だけで本文をそのまま起票し、再実行しても重複作成しない", async () => {
    const h = buildSyncHarness({
      children: [CHILD_A, CHILD_B],
      initialParentBody: PARENT_BODY,
      claudeResponses: [impact(CHILD_B), impact(CHILD_B)],
    });
    await h.run();

    assert.deepEqual(models(h.state.requests), [["inline", "haiku"]]);
    assertVerbatim(h, CHILD_B);
    assert.ok(h.state.parentBody.includes("判定結果"));

    const second = await h.run();
    assert.ok(second.success && second.data);
    assert.equal(second.data.outcome.getValue(), "skipped");
    assert.equal(h.createdIssues.length, 1);
  });

  it("登録 2 件以上で影響先が 0 件なら起票せず Wait へ退避する", async () => {
    const h = buildSyncHarness({
      children: [CHILD_A, CHILD_B],
      claudeResponses: [
        { needs_human_decision: false, sync_summary: "対象なし", targets: [] },
      ],
    });
    const res = await h.run();

    assert.ok(res.success && res.data);
    assert.equal(res.data.outcome.getValue(), "escalated_wait");
    assert.equal(h.createdIssues.length, 0);
    assert.match(h.comments[0] ?? "", /対象なし/);
    assert.ok(h.syncedLabels.some((l) => l.status === "wait"));
  });

  it("影響先が複数なら projectDecomposer へ本文維持ルールを渡して分割し、補足を追記する", async () => {
    const h = buildSyncHarness({
      children: [CHILD_A, CHILD_B],
      humanComments: ["上限は 10 件にしてください"],
      claudeResponses: [
        impact(CHILD_A, CHILD_B),
        impact(CHILD_A, CHILD_B),
        supplement,
      ],
    });
    await h.run();

    assert.deepEqual(models(h.state.requests), [
      ["inline", "haiku"],
      ["project-sync.md", "sonnet"],
      ["inline", "haiku"],
    ]);
    assert.match(
      h.state.requests[1]?.variables?.toPlain().HUMAN_COMMENTS ?? "",
      /上限は 10 件[\s\S]*本文の維持ルール/,
    );
    assert.equal(h.createdIssues.length, 2);
    for (const { body } of h.createdIssues) {
      assert.ok(body.endsWith("## 補足\n\n- 上限は 10 件"));
    }
  });

  it("判断不能（needs_human_decision）なら起票せず Wait へ退避する", async () => {
    const h = buildSyncHarness({
      children: [CHILD_A, CHILD_B],
      claudeResponses: [
        { needs_human_decision: true, decision_reason: "対象が不明" },
      ],
    });
    const res = await h.run();

    assert.ok(res.success && res.data);
    assert.equal(res.data.outcome.getValue(), "escalated_wait");
    assert.equal(h.createdIssues.length, 0);
    assert.equal(h.state.claudeCalls, 1);
    assert.match(h.comments[0] ?? "", /対象が不明/);
    assert.ok(h.syncedLabels.some((l) => l.status === "wait"));
  });
});
