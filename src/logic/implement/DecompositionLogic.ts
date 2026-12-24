import { inject, injectable } from "inversify";
import {
  DEFAULT_AI_LABEL,
  LABEL_PREFIX_STATUS,
} from "../../../core/entities/constants/index.ts";
import type {
  ProjectChildTaskDto,
  RiskMatrixDto,
} from "../../../core/entities/dto/index.ts";
import {
  BodyVo,
  DEFAULT_RISK_MATRIX_DTO,
  FlagVo,
  type IssueNumber,
  KANBAN_STATUS_VALUES,
  KanbanStatus,
  type RiskMatrixPlain,
  TitleVo,
} from "../../../core/entities/vo/index.ts";
import { DI_TYPES } from "../../DITypes.ts";
import type {
  ChildTaskDependencyGraphDto,
  DecompositionMode,
  IDecompositionLogic,
  ProjectDecompositionEligibilityDto,
  RawChildTaskInputDto,
  ResolvedTargetRepositoryDto,
} from "../interfaces/IDecompositionLogic.ts";
import type { IKanbanLogic } from "../interfaces/IKanbanLogic.ts";
import type { IRiskLogic } from "../interfaces/IRiskLogic.ts";

const SYNC_AWARE_STATUS_SET: ReadonlySet<string> = new Set<string>(
  KANBAN_STATUS_VALUES,
);

@injectable()
export class DecompositionLogic implements IDecompositionLogic {
  constructor(
    @inject(DI_TYPES.KanbanLogic) private readonly kanbanLogic: IKanbanLogic,
    @inject(DI_TYPES.RiskLogic) private readonly riskLogic: IRiskLogic,
  ) {}
  evaluateDecompositionEligibility({
    issueState,
    currentLabels,
    issueEvents = [],
    triggerLabel = "",
    aiLabel = DEFAULT_AI_LABEL,
    hasParent = false,
    existingSubIssueCount = 0,
    parentInDifferentRepository = false,
  }: Parameters<
    IDecompositionLogic["evaluateDecompositionEligibility"]
  >[0]): ProjectDecompositionEligibilityDto {
    const trig =
      typeof triggerLabel === "string"
        ? triggerLabel
        : (triggerLabel?.getValue() ?? "");
    if (
      String(issueState ?? "")
        .trim()
        .toLowerCase() !== "open"
    )
      return {
        eligible: false,
        skipWithoutEscalation: true,
        reason: "Issue is not open.",
      };
    if (!this.riskLogic.hasLabel(currentLabels, aiLabel))
      return {
        eligible: false,
        skipWithoutEscalation: true,
        reason: "Missing AI label.",
      };
    if (
      !this.kanbanLogic
        .resolveLatestStatus(currentLabels, issueEvents, trig)
        ?.isGroup()
    )
      return {
        eligible: false,
        skipWithoutEscalation: true,
        reason: "Latest Kanban status is not ProjectGroup / TaskGroup.",
      };
    if (hasParent && !parentInDifferentRepository)
      return {
        eligible: false,
        skipWithoutEscalation: true,
        reason: "Child sub-issue cannot be decomposed as a parent Project.",
      };
    if (existingSubIssueCount !== 0)
      return {
        eligible: false,
        skipWithoutEscalation: true,
        reason: `Already decomposed (${existingSubIssueCount} sub-issue(s) exist).`,
      };
    return {
      eligible: true,
      skipWithoutEscalation: false,
      reason: "Eligible for decomposition.",
    };
  }
  resolveDecompositionMode({
    currentLabels,
    issueEvents = [],
    triggerLabel = "",
  }: Parameters<
    IDecompositionLogic["resolveDecompositionMode"]
  >[0]): DecompositionMode | null {
    const trig =
        typeof triggerLabel === "string"
          ? triggerLabel
          : (triggerLabel?.getValue() ?? ""),
      key = this.kanbanLogic.pickLatestPrefixedValue(
        currentLabels,
        LABEL_PREFIX_STATUS,
        SYNC_AWARE_STATUS_SET,
        issueEvents,
        trig,
      );
    if (key === "sync") return "sync";
    if (key === "projectgroup" || key === "taskgroup") return "group";
    return null;
  }
  normalizeDecomposedChildTask(
    task: RawChildTaskInputDto,
    riskMatrix: RiskMatrixDto | RiskMatrixPlain = DEFAULT_RISK_MATRIX_DTO,
  ): ProjectChildTaskDto & { readonly initialStatus: KanbanStatus } {
    const impact = this.riskLogic.normalizeImpact(task.impact, "Low"),
      severity = this.riskLogic.normalizeSeverity(task.severity, "Low");
    return {
      title: new TitleVo(String(task.title ?? "").trim()),
      aiEligible: new FlagVo(
        task.ai_eligible !== false &&
          this.riskLogic.isAllowedInMatrix(impact, severity, riskMatrix),
      ),
      impact,
      severity,
      specMarkdown: new BodyVo(String(task.spec_markdown ?? "")),
      initialStatus: KanbanStatus.Backlog,
    };
  }
  resolveTargetRepository(
    targetRepository: string | null | undefined,
    parentRepository: string,
    children: readonly string[],
  ): ResolvedTargetRepositoryDto {
    const parent = parentRepository.trim().toLowerCase();
    const requested = String(targetRepository ?? "")
      .trim()
      .toLowerCase();
    if (requested === "" || requested === parent) {
      return { repository: parent, unregistered: false, requested: null };
    }
    const allowed = children.some((c) => c.trim().toLowerCase() === requested);
    return allowed
      ? { repository: requested, unregistered: false, requested: null }
      : { repository: parent, unregistered: true, requested };
  }
  resolveGroupDecompositionTargets({
    tasks,
    parentRepository,
    configuredChildren = [],
  }: Parameters<
    IDecompositionLogic["resolveGroupDecompositionTargets"]
  >[0]): readonly ResolvedTargetRepositoryDto[] {
    const parent = parentRepository.trim().toLowerCase(),
      known = new Set(
        configuredChildren.map((c) => c.trim().toLowerCase()).filter(Boolean),
      );
    return tasks.map((task) => {
      const requested = String(task.target_repository ?? "")
        .trim()
        .toLowerCase();
      if (requested === "" || requested === parent || known.has(requested)) {
        return { repository: parent, unregistered: false, requested: null };
      }
      return { repository: parent, unregistered: true, requested };
    });
  }
  formatIssueReference(
    issueNumber: IssueNumber | number,
    repository: string,
    parentRepository: string,
  ): string {
    const num =
      typeof issueNumber === "number" ? issueNumber : issueNumber.getValue();
    const repo = repository.trim().toLowerCase();
    return repo === "" || repo === parentRepository.trim().toLowerCase()
      ? `#${num}`
      : `${repo}#${num}`;
  }
  // 表示専用の純粋計算。結果はステータス遷移・ブロック判定には使わない。
  resolveChildTaskDependencyGraph(
    tasks: readonly RawChildTaskInputDto[],
  ): ChildTaskDependencyGraphDto {
    const n = tasks.length;
    if (n === 0) return { dependencies: [], criticalPath: [] };
    // 旧形式（全タスクで depends_on が配列でない）は推奨順序どおりの直列チェーンとみなす
    const legacy = tasks.every((t) => !Array.isArray(t?.depends_on));
    const dependencies = tasks.map((t, idx): number[] => {
      if (legacy) return idx > 0 ? [idx - 1] : [];
      const deps = new Set<number>();
      for (const v of Array.isArray(t?.depends_on) ? t.depends_on : []) {
        const s = String(v ?? "").trim();
        if (!/^\d+$/.test(s)) continue;
        const d = Number(s) - 1;
        if (d >= 0 && d < idx) deps.add(d);
      }
      return [...deps].sort((a, b) => a - b);
    });
    // インデックス順がトポロジカル順のため、後ろから「i から始まる最長パス長」を DP で求める。
    // 同じ長さでは小さい番号を優先して辞書順最小のパスを選ぶ。
    const length = new Array<number>(n).fill(1),
      next = new Array<number>(n).fill(-1);
    for (let i = n - 1; i >= 0; i--)
      for (let j = i + 1; j < n; j++)
        if (dependencies[j].includes(i) && length[j] + 1 > length[i]) {
          length[i] = length[j] + 1;
          next[i] = j;
        }
    let start = 0;
    for (let i = 1; i < n; i++) if (length[i] > length[start]) start = i;
    const criticalPath: number[] = [];
    for (let i = start; i >= 0; i = next[i]) criticalPath.push(i);
    return { dependencies, criticalPath };
  }
}
