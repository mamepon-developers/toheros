import {
  type getMessages,
  PROJECT_DECOMPOSED_MARKER,
} from "../../../core/entities/constants/index.ts";
import type {
  DecomposeProjectResultDto,
  ProjectChildTaskDto,
  ProjectDecomposerOutputDto,
  ToherosConfigDto,
} from "../../../core/entities/dto/index.ts";
import type { LogicResult } from "../../../core/entities/errors/index.ts";
import { ErrorCode, ok } from "../../../core/entities/errors/index.ts";
import type { SupportedLocale } from "../../../core/entities/i18n/index.ts";
import type {
  DecomposeProjectOutcomeVo,
  IssueNumber,
  KanbanStatus,
} from "../../../core/entities/vo/index.ts";
import {
  RepositorySlug,
  VersionBumpVo,
} from "../../../core/entities/vo/index.ts";
import type {
  ChildTaskDependencyGraphDto,
  IDecompositionLogic,
  RawChildTaskInputDto,
  ResolvedTargetRepositoryDto,
} from "../../logic/interfaces/IDecompositionLogic.ts";
import type { IIssuePresenter } from "../../presenter/interfaces/IIssuePresenter.ts";

/** 統合ブランチを作成しない終了経路の結果を組み立てる。 */
export const decomposeResult = (
  outcome: DecomposeProjectOutcomeVo,
  createdChildNumbers: readonly IssueNumber[] = [],
): LogicResult<DecomposeProjectResultDto> =>
  ok(ErrorCode.Success, {
    outcome,
    createdChildNumbers,
    integrationBranch: null,
  });

export type DecomposerRawTask = RawChildTaskInputDto & {
  readonly version_bump?: string;
  readonly overview?: string;
  readonly investigation?: string;
  readonly acceptance_criteria?: string;
  readonly test_plan?: string;
  readonly risk_rationale?: string;
};

export const toDecomposerRawTasks = (
  tasks: ProjectDecomposerOutputDto["tasks"],
): DecomposerRawTask[] =>
  tasks
    .filter((t) => Boolean(t.title.getValue().trim()))
    .map((t) => ({
      title: t.title.getValue(),
      impact: t.impact?.getValue(),
      severity: t.severity?.getValue(),
      version_bump: t.versionBump?.getValue(),
      ai_eligible: t.aiEligible?.getValue(),
      spec_markdown: t.specMarkdown?.getValue(),
      depends_on: t.hasDependsOn.getValue()
        ? t.dependsOn.map((d) => d.getValue())
        : undefined,
      overview: t.overview?.getValue(),
      investigation: t.investigation?.getValue(),
      acceptance_criteria: t.acceptanceCriteria?.getValue(),
      test_plan: t.testPlan?.getValue(),
      risk_rationale: t.riskRationale?.getValue(),
      target_repository: t.targetRepository?.getValue(),
    }));

export type PreparedDecomposedChildTask = {
  readonly idx: number;
  readonly norm: ProjectChildTaskDto & { readonly initialStatus: KanbanStatus };
  readonly versionBump: VersionBumpVo;
  readonly target: RepositorySlug;
  readonly body: string;
};

const stripHeading = (t?: string | null): string =>
  String(t ?? "")
    .trim()
    .replace(/^##\s*\d+\..*\r?\n+/, "")
    .trim();

export function prepareDecomposedChildTasks(input: {
  readonly rawTasks: readonly DecomposerRawTask[];
  readonly targets: readonly ResolvedTargetRepositoryDto[];
  readonly parentSlug: string;
  readonly parentIssueNumber: IssueNumber;
  readonly config: ToherosConfigDto;
  readonly locale: SupportedLocale;
  readonly msg: ReturnType<typeof getMessages>;
  readonly decompositionLogic: IDecompositionLogic;
  readonly issuePresenter: IIssuePresenter;
  readonly localizeTerm?: (text: string) => string;
}): PreparedDecomposedChildTask[] {
  const {
      rawTasks,
      targets,
      parentSlug,
      parentIssueNumber,
      config,
      locale,
      msg,
      decompositionLogic,
      issuePresenter,
      localizeTerm = (t: string) => t,
    } = input,
    aiLabel = config.aiLabel.getValue(),
    g = config.guardrails;
  return rawTasks.map((raw, idx) => {
    const norm = decompositionLogic.normalizeDecomposedChildTask(
        raw,
        g.gate1.riskMatrix,
      ),
      versionBump = VersionBumpVo.fromValue(raw.version_bump),
      banner = !norm.aiEligible.getValue()
        ? msg.decomposeHumanTaskBanner(aiLabel)
        : "",
      specVars = {
        AUTHOR_NOTES_BLOCK: localizeTerm(
          msg.decomposeParentProjectNote(
            parentIssueNumber.getValue(),
            idx + 1,
            rawTasks.length,
          ),
        ),
        HUMAN_DECISION_BANNER: banner,
        AI_LABEL: aiLabel,
        IMPACT: norm.impact.getValue(),
        SEVERITY: norm.severity.getValue(),
        VERSION_BUMP: versionBump.toLabel(),
        OVERVIEW_SECTION: stripHeading(raw.overview) || norm.title.getValue(),
        INVESTIGATION_SECTION:
          stripHeading(raw.investigation) || msg.noInvestigation,
        ACCEPTANCE_CRITERIA_SECTION:
          stripHeading(raw.acceptance_criteria) ||
          msg.defaultAcceptanceCriteriaLine(
            config.commands.typecheck.getValue(),
            config.commands.test.getValue(),
          ),
        TEST_PLAN_SECTION:
          stripHeading(raw.test_plan) ||
          msg.defaultTestPlanLine(config.commands.test.getValue()),
        RISK_RATIONALE_SECTION:
          stripHeading(raw.risk_rationale) ||
          `- Impact: ${norm.impact.getValue()} / Severity: ${norm.severity.getValue()}`,
      },
      target = targets[idx].repository,
      // 他リポジトリ宛ては ai-spec-generated マーカーを含めない要件レベル本文にし、子側 write-spec を起動可能にする
      body =
        target === parentSlug
          ? issuePresenter.renderSpecBody(specVars, locale)
          : msg.decomposeChildRepositoryRequirementBody(
              `${parentSlug}#${parentIssueNumber.getValue()}`,
              specVars.OVERVIEW_SECTION,
              specVars.ACCEPTANCE_CRITERIA_SECTION,
            );
    return {
      idx,
      norm,
      versionBump,
      target: new RepositorySlug(target),
      body,
    };
  });
}

/**
 * 子 Issue 一覧の後に置くクリティカルパス見出し・注記・行・Mermaid 依存グラフを生成する。
 * 出力は親 Issue の表示専用であり、子 Issue の着手順・ステータス遷移は強制しない
 * （実際の遷移強制は `STATE_TRANSITIONS` / `StateTransitionLogic` が担う）。
 */
export function renderCriticalPath(
  graph: ChildTaskDependencyGraphDto,
  refOf: (i: number) => string,
  msg: ReturnType<typeof getMessages>,
): string[] {
  const path = graph.criticalPath;
  if (path.length === 0) return [];
  const node = (i: number): string => `T${i + 1}["${refOf(i)}"]`;
  const mermaid = [
    "\n```mermaid",
    "flowchart LR",
    ...graph.dependencies.flatMap((deps, i) =>
      deps.length > 0
        ? deps.map((d) => `  ${node(d)} --> ${node(i)}`)
        : graph.dependencies.some((ds) => ds.includes(i))
          ? []
          : [`  ${node(i)}`],
    ),
    "  classDef critical stroke:#d73a49,stroke-width:3px",
    `  class ${path.map((i) => `T${i + 1}`).join(",")} critical`,
    "```",
  ];
  return [
    `\n${msg.decomposeCriticalPathHeading}`,
    msg.decomposeCriticalPathAdvisoryNote,
    msg.decomposeCriticalPathLine(path.map(refOf).join(" → "), path.length),
    ...mermaid,
  ];
}

export function buildDecomposedParentSection(input: {
  readonly branchNote: string;
  readonly parentBump: VersionBumpVo;
  readonly summary: string;
  readonly lines: readonly string[];
  readonly graph: ChildTaskDependencyGraphDto;
  readonly refOf: (i: number) => string;
  readonly msg: ReturnType<typeof getMessages>;
}): string {
  const { branchNote, parentBump, summary, lines, graph, refOf, msg } = input;
  return [
    PROJECT_DECOMPOSED_MARKER,
    msg.decomposedSubIssuesHeading,
    branchNote ? `${branchNote}\n` : "",
    `**Version impact (SemVer)**: \`${parentBump.toLabel()}\`\n`,
    summary ? `${summary}\n` : "",
    ...lines,
    ...renderCriticalPath(graph, refOf, msg),
  ]
    .filter(Boolean)
    .join("\n");
}

/** 先頭の見出し段落のみ呼称を置換する（Issue タイトル等のユーザー由来文字列は変えない）。 */
export const localizeDecomposeHeading = (
  text: string,
  term: (text: string) => string,
): string => {
  const i = text.indexOf("\n\n");
  return i < 0 ? term(text) : term(text.slice(0, i)) + text.slice(i);
};

export const formatDecomposeDecisionWaitReason = (
  decisionReason: string | undefined,
  aiLabel: string,
  msg: ReturnType<typeof getMessages>,
  term: (text: string) => string,
): string => {
  const token = "\u0000DECISION_REASON\u0000",
    decisionText = decisionReason || term(msg.decomposeNeedsDecisionDefault);
  return term(msg.decomposeNeedsDecisionReason(token, aiLabel)).replace(
    token,
    () => decisionText,
  );
};
