import { mkdirSync, writeFileSync } from "node:fs";
import {
  DEFAULT_AI_LABEL,
  getMessages,
  LABEL_HUMAN_DECISION_REQUIRED,
} from "../../../core/entities/constants/index.ts";
import { WaitReasonCategory } from "../../../core/entities/constants/WaitReasonConst.ts";
import {
  type AgentConfigDiffCheckDto,
  type ImplementThinkOutputDto,
  type PatchArtifactDto,
  parseAcceptanceCheckOutput,
  type RevisePrContextDto,
  type RevisionSummaryDto,
  serializePatchArtifact,
  serializeRevisionSummary,
  serializeThinkResult,
  THINK_RESULT_SCHEMA_VERSION,
  type ThinkResultDto,
  unwrapParsed,
} from "../../../core/entities/dto/index.ts";
import {
  AppError,
  ErrorCode,
  fail,
  type LogicResult,
  ok,
} from "../../../core/entities/errors/index.ts";
import {
  DEFAULT_LOCALE,
  formatAgentConfigDiffToolBlockedWaitReason,
  formatAgentConfigInspectionFailedWaitReason,
  isAgentConfigToolGuardReason,
  renderUnifiedHumanDecisionComment,
  type SupportedLocale,
} from "../../../core/entities/i18n/index.ts";
import {
  AGENT_CONFIG_STATUS_PATHSPECS,
  buildAgentConfigInspectionFailure,
  evaluateAgentConfigPaths,
  extractAgentGuardDiffPaths,
  extractAgentGuardNumstatPaths,
  extractProtectedPathFailureReason,
  filterAgentConfigFilePaths,
  isAgentConfigFilePath,
  maskCiSecrets,
  type QualityGateFailureDetail,
  resolveImplementArtifactPaths,
  resolvePromoteReleaseArtifactPaths,
  resolveRevisePrArtifactPaths,
} from "../../../core/entities/utility/index.ts";
import {
  type BranchName,
  type CommitSha,
  FlagVo,
  type KanbanStatus,
  type LabelName,
  PositiveIntVo,
  type PullRequestNumber,
  type RepositorySlug,
  TextVo,
  ThinkResultStatusVo,
} from "../../../core/entities/vo/index.ts";
import type { IAgentConfigGuardLogic } from "../../logic/interfaces/IAgentConfigGuardLogic.ts";
import type { IIssuePresenter } from "../../presenter/interfaces/IIssuePresenter.ts";
import type { IKanbanPresenter } from "../../presenter/interfaces/IKanbanPresenter.ts";
import type { IPullRequestPresenter } from "../../presenter/interfaces/IPullRequestPresenter.ts";
import type { IGitWorkspace } from "../../workspace/interfaces/IGitWorkspace.ts";
import { configuredBoardOption } from "./configuredBoardOption.ts";

const FALLBACK_AGENT_CONFIG_GUARD_LOGIC: IAgentConfigGuardLogic = {
  statusPathspecs: () => AGENT_CONFIG_STATUS_PATHSPECS,
  isAgentConfigPath: (filePath) => isAgentConfigFilePath(filePath),
  findAgentConfigPaths: (filePaths) => filterAgentConfigFilePaths(filePaths),
  extractDiffPaths: (rawDiff) => extractAgentGuardDiffPaths(rawDiff),
  extractNumstatPaths: (numstatOutput) =>
    extractAgentGuardNumstatPaths(numstatOutput),
  evaluatePaths: (candidatePaths) => evaluateAgentConfigPaths(candidatePaths),
  buildInspectionFailure: (detail) => buildAgentConfigInspectionFailure(detail),
};

/** DI 注入インスタンスを優先し、テストの手動コンストラクタ等で省略された場合も fail-open させない。 */
export function resolveAgentConfigGuardLogic(
  injected?: IAgentConfigGuardLogic,
): IAgentConfigGuardLogic {
  return injected ?? FALLBACK_AGENT_CONFIG_GUARD_LOGIC;
}

export function formatAgentConfigCheckWaitReason(
  check: AgentConfigDiffCheckDto,
  locale: SupportedLocale = DEFAULT_LOCALE,
): string | null {
  if (check.safe.getValue()) return null;
  if (check.inspectionFailed.getValue()) {
    return formatAgentConfigInspectionFailedWaitReason({
      errorDetail: check.failureDetail?.getValue() ?? null,
      locale,
    });
  }
  return formatAgentConfigDiffToolBlockedWaitReason({
    paths: check.matchedPaths.map((p) => p.getValue()),
    locale,
  });
}

/**
 * ツール付き Claude 実行の直前（および head checkout 直後）に、
 * merge-base 基準のコミット済み差分と作業ツリー（未コミット・未追跡・gitignore 対象）を検査する。
 * base 取得失敗や git 実行失敗時は fail-closed で `waitReason` を返す。
 */
export function inspectWorkspaceAgentConfigBeforeTools(input: {
  readonly git: IGitWorkspace;
  readonly guard: IAgentConfigGuardLogic;
  readonly baseBranch: BranchName | null | undefined;
  readonly cwd?: TextVo | string;
  readonly head?: CommitSha | null;
  readonly extraPaths?: readonly string[];
  readonly locale?: SupportedLocale;
}): {
  readonly check: AgentConfigDiffCheckDto;
  readonly waitReason: string | null;
} {
  const {
    git,
    guard,
    baseBranch,
    cwd,
    head,
    extraPaths = [],
    locale = DEFAULT_LOCALE,
  } = input;
  const baseVal = baseBranch ? baseBranch.getValue().trim() : "";
  if (!baseBranch || !baseVal) {
    const check = guard.buildInspectionFailure("Base branch is missing.");
    return {
      check,
      waitReason: formatAgentConfigCheckWaitReason(check, locale),
    };
  }
  try {
    const workspacePaths =
      typeof git.listChangedAndWorkingTreeFiles === "function"
        ? git.listChangedAndWorkingTreeFiles(baseBranch, {
            cwd,
            head,
            statusPathspecs: guard.statusPathspecs(),
          })
        : typeof git.changedFiles === "function"
          ? git.changedFiles(baseBranch, { cwd })
          : [];
    const check = guard.evaluatePaths([...workspacePaths, ...extraPaths]);
    return {
      check,
      waitReason: formatAgentConfigCheckWaitReason(check, locale),
    };
  } catch (err) {
    const detail = maskCiSecrets(
      err instanceof Error ? err.message : String(err),
    );
    const check = guard.buildInspectionFailure(detail);
    return {
      check,
      waitReason: formatAgentConfigCheckWaitReason(check, locale),
    };
  }
}

function buildEmptyArtifactAndResult(
  baseSha: CommitSha,
  status: ThinkResultStatusVo,
  qualityGates: ThinkResultDto["qualityGates"] = [],
): {
  readonly artifact: PatchArtifactDto;
  readonly thinkResult: ThinkResultDto;
  readonly resultJson: string;
} {
  const artifact: PatchArtifactDto = {
    baseSha,
    patch: new TextVo(""),
    changedFiles: [],
    modeChanges: [],
  };
  const thinkResult: ThinkResultDto = {
    schemaVersion: new PositiveIntVo(THINK_RESULT_SCHEMA_VERSION),
    status,
    qualityGates,
    acceptanceCriteria: [],
  };
  return {
    artifact,
    thinkResult,
    resultJson: serializeThinkResult(thinkResult),
  };
}

export function persistEmptyImplementThinkOutput(
  baseSha: CommitSha,
  status: ThinkResultStatusVo,
  qualityGates: ThinkResultDto["qualityGates"],
  artifactDir?: string,
  agentErrorMessage: string | null = null,
): LogicResult<ImplementThinkOutputDto> {
  const { artifact, thinkResult, resultJson } = buildEmptyArtifactAndResult(
    baseSha,
    status,
    qualityGates,
  );
  if (artifactDir) {
    const p = resolveImplementArtifactPaths(artifactDir);
    mkdirSync(artifactDir, { recursive: true });
    writeFileSync(
      p.patchPath,
      serializePatchArtifact(
        artifact,
        agentErrorMessage ? { agentErrorMessage } : undefined,
      ),
      "utf8",
    );
    writeFileSync(p.thinkResultPath, resultJson, "utf8");
  }
  return ok(ErrorCode.Success, {
    artifact,
    thinkResult,
    resultJson: new TextVo(resultJson),
    ...(agentErrorMessage
      ? { agentErrorMessage: new TextVo(agentErrorMessage) }
      : {}),
  });
}

export function persistEmptyRevisePrThinkOutput(
  baseSha: CommitSha,
  status: ThinkResultStatusVo,
  artifactDir: string,
  agentErrorMessage: string | null = null,
): LogicResult<PatchArtifactDto> {
  const { artifact, resultJson } = buildEmptyArtifactAndResult(baseSha, status);
  const paths = resolveRevisePrArtifactPaths(artifactDir);
  mkdirSync(artifactDir, { recursive: true });
  writeFileSync(
    paths.patchPath,
    serializePatchArtifact(
      artifact,
      agentErrorMessage ? { agentErrorMessage } : undefined,
    ),
    "utf8",
  );
  writeFileSync(paths.thinkResultPath, resultJson, "utf8");
  return ok(ErrorCode.Success, artifact);
}

export function persistBlockedPromoteReleaseThinkOutput(
  baseSha: CommitSha,
  waitReason: string,
  artifactDir: string,
): LogicResult<PatchArtifactDto> {
  const { artifact, resultJson } = buildEmptyArtifactAndResult(
    baseSha,
    ThinkResultStatusVo.Failed,
  );
  const paths = resolvePromoteReleaseArtifactPaths(artifactDir);
  mkdirSync(artifactDir, { recursive: true });
  writeFileSync(
    paths.patchPath,
    serializePatchArtifact(artifact, { agentErrorMessage: waitReason }),
    "utf8",
  );
  writeFileSync(paths.thinkResultPath, resultJson, "utf8");
  return ok(ErrorCode.Success, artifact);
}

/** Pull Request 上へ統一形式の Wait 理由コメントを投稿し、PR の AI ラベルを除去する（best-effort）。 */
export async function postPullRequestWaitComment(input: {
  readonly prPresenter: IPullRequestPresenter;
  readonly repository: RepositorySlug;
  readonly pullRequestNumber: PullRequestNumber;
  readonly reason: string;
  readonly locale: SupportedLocale;
  readonly category: WaitReasonCategory;
  readonly aiLabel?: LabelName | null;
}): Promise<void> {
  const {
    prPresenter,
    repository,
    pullRequestNumber,
    reason,
    locale,
    category,
    aiLabel,
  } = input;
  const effectiveAiLabel = aiLabel ? aiLabel.getValue().trim() : "";
  if (typeof prPresenter.removeAiLabel === "function" && aiLabel) {
    await prPresenter
      .removeAiLabel(repository, pullRequestNumber, aiLabel)
      .catch(() => {});
  }
  if (typeof prPresenter.postComment !== "function") return;
  const msgs = getMessages(locale);
  const body = renderUnifiedHumanDecisionComment({
    locale,
    reason,
    categoryLabel: msgs.waitReasonLabels[category],
    pullRequestNumber: pullRequestNumber.getValue(),
    humanDecisionLabel: LABEL_HUMAN_DECISION_REQUIRED,
    aiLabel: effectiveAiLabel || DEFAULT_AI_LABEL,
  });
  await prPresenter
    .postComment(repository, pullRequestNumber, body)
    .catch(() => {});
}

export function resolveAcceptanceCheckIndices(
  checkRaw: unknown,
  activeUnchecked: readonly { readonly index: { getValue(): number } }[],
): {
  readonly verifiedIndices: number[];
  readonly unmetIndices: number[];
} {
  const hasPayload =
      typeof checkRaw === "object" &&
      checkRaw !== null &&
      ("verified_indices" in checkRaw || "unmet_required_indices" in checkRaw),
    check = unwrapParsed(parseAcceptanceCheckOutput(checkRaw)),
    activeSet = new Set(activeUnchecked.map((i) => i.index.getValue())),
    explicitUnmet = check.unmetRequiredIndices
      .map((n) => n.getValue())
      .filter((idx) => activeSet.has(idx)),
    explicitUnmetSet = new Set(explicitUnmet),
    rawVerified = check.verifiedIndices
      .map((n) => n.getValue())
      .filter((idx) => activeSet.has(idx) && !explicitUnmetSet.has(idx)),
    rawVerifiedSet = new Set(rawVerified),
    unmetIndices =
      explicitUnmet.length > 0
        ? explicitUnmet
        : hasPayload
          ? activeUnchecked
              .map((i) => i.index.getValue())
              .filter(
                (idx) => !rawVerifiedSet.has(idx) || explicitUnmetSet.has(idx),
              )
          : [];
  return { verifiedIndices: rawVerified, unmetIndices };
}

export function persistCompletedRevisePrThinkOutput(input: {
  readonly artifact: PatchArtifactDto;
  readonly artifactDir: string;
  readonly unchecked: readonly {
    readonly index: { getValue(): number };
    readonly text: TextVo;
  }[];
  readonly exemptSet: ReadonlySet<number>;
  readonly verifiedIndices: readonly number[];
  readonly unmetIndices: readonly number[];
  readonly revisionSummary: RevisionSummaryDto | null;
  readonly qualityGateErrorMessage: string | null;
  readonly agentErrorMessage: string | null;
}): void {
  const {
      artifact,
      artifactDir,
      unchecked,
      exemptSet,
      verifiedIndices,
      unmetIndices,
      revisionSummary,
      qualityGateErrorMessage,
      agentErrorMessage,
    } = input,
    vSet = new Set(verifiedIndices),
    uSet = new Set(unmetIndices),
    gatePassed = qualityGateErrorMessage === null,
    thinkResult: ThinkResultDto = {
      schemaVersion: new PositiveIntVo(THINK_RESULT_SCHEMA_VERSION),
      status:
        !gatePassed || agentErrorMessage !== null
          ? ThinkResultStatusVo.Failed
          : unmetIndices.length > 0
            ? ThinkResultStatusVo.Wait
            : ThinkResultStatusVo.Success,
      qualityGates: [
        { name: new TextVo("quality-gates"), passed: new FlagVo(gatePassed) },
      ],
      acceptanceCriteria: unchecked.map((i) => {
        const idx = i.index.getValue();
        return {
          criterion: i.text,
          satisfied: new FlagVo(
            exemptSet.has(idx) || (vSet.has(idx) && !uSet.has(idx)),
          ),
        };
      }),
    },
    paths = resolveRevisePrArtifactPaths(artifactDir);
  mkdirSync(artifactDir, { recursive: true });
  writeFileSync(
    paths.patchPath,
    serializePatchArtifact(artifact, {
      verifiedChecklistIndices: [...verifiedIndices],
      unmetRequiredIndices: [...unmetIndices],
      revisionSummary: revisionSummary
        ? serializeRevisionSummary(revisionSummary)
        : null,
      qualityGateErrorMessage,
      agentErrorMessage,
    }),
    "utf8",
  );
  writeFileSync(
    paths.thinkResultPath,
    serializeThinkResult(thinkResult),
    "utf8",
  );
}

export async function escalateReviseAgentConfigWait(input: {
  readonly ctx: RevisePrContextDto;
  readonly reason: string;
  readonly prPresenter: IPullRequestPresenter;
  readonly kanbanPresenter: IKanbanPresenter;
  readonly issuePresenter: IIssuePresenter;
  readonly failureStatus: KanbanStatus;
}): Promise<void> {
  const {
      ctx,
      reason,
      prPresenter,
      kanbanPresenter,
      issuePresenter,
      failureStatus,
    } = input,
    { pullRequest: pr, linkedIssue, config } = ctx,
    locale = config.locale.getValue(),
    repo = pr.repository,
    prNum = pr.pullRequestNumber;
  await prPresenter.setAutoReleaseGateLabel(repo, prNum, false).catch(() => {});
  await postPullRequestWaitComment({
    prPresenter,
    repository: repo,
    pullRequestNumber: prNum,
    reason,
    locale,
    category: WaitReasonCategory.GateRejected,
    aiLabel: config.aiLabel,
  });
  if (linkedIssue) {
    await kanbanPresenter
      .syncIssueLabels({
        repository: repo,
        issueNumber: linkedIssue.issueNumber,
        ...configuredBoardOption(config.board),
        status: failureStatus,
      })
      .catch(() => {});
    await issuePresenter
      .postWaitComment(
        repo,
        linkedIssue.issueNumber,
        reason,
        locale,
        WaitReasonCategory.GateRejected,
        config.aiLabel,
        undefined,
        { pullRequestNumber: prNum.getValue() },
      )
      .catch(() => {});
  }
}

export function hasAgentConfigProtectedPathFailure(
  protectedReason: string | null,
): boolean {
  if (protectedReason === null) return false;
  const candidatePaths: string[] = [];
  for (const line of protectedReason.split("\n")) {
    const modMatch = /Protected path modified:\s*([^\s(]+)/i.exec(line);
    if (modMatch?.[1]) candidatePaths.push(modMatch[1].trim());
    const refMatch =
      /Refusing to push changes to protected paths:\s*(.+)$/i.exec(line);
    if (refMatch?.[1]) {
      for (const p of refMatch[1].split(",")) {
        const trimmed = p.replace(/\s*\(direct merge error:.*$/i, "").trim();
        if (trimmed) candidatePaths.push(trimmed);
      }
    }
  }
  return filterAgentConfigFilePaths(candidatePaths).length > 0;
}

export async function failRevisePrWithWait(input: {
  readonly ctx: RevisePrContextDto;
  readonly err: unknown;
  readonly prPresenter: IPullRequestPresenter;
  readonly kanbanPresenter: IKanbanPresenter;
  readonly issuePresenter: IIssuePresenter;
  readonly failureStatus: KanbanStatus;
  readonly qualityGateDetail?: QualityGateFailureDetail | null;
  readonly extraNotice?: string | null;
}): Promise<LogicResult<never>> {
  const {
      ctx,
      err,
      prPresenter,
      kanbanPresenter,
      issuePresenter,
      failureStatus,
      qualityGateDetail = null,
      extraNotice = null,
    } = input,
    errMsg = err instanceof Error ? err.message : String(err);
  if (isAgentConfigToolGuardReason(errMsg)) {
    await escalateReviseAgentConfigWait({
      ctx,
      reason: errMsg,
      prPresenter,
      kanbanPresenter,
      issuePresenter,
      failureStatus,
    });
    return fail(
      err instanceof AppError ? err.code : ErrorCode.ValidationError,
      errMsg,
    );
  }
  const { pullRequest: pr, linkedIssue, config } = ctx,
    locale = config.locale.getValue(),
    m = getMessages(locale),
    repo = pr.repository,
    prNum = pr.pullRequestNumber,
    protectedReason = extractProtectedPathFailureReason(err);
  await prPresenter.setAutoReleaseGateLabel(repo, prNum, false).catch(() => {});
  if (
    protectedReason !== null &&
    hasAgentConfigProtectedPathFailure(protectedReason)
  ) {
    await postPullRequestWaitComment({
      prPresenter,
      repository: repo,
      pullRequestNumber: prNum,
      reason: `${m.reviseErrorWaitReason(prNum.getValue(), m.runLogSuffix(ctx.runUrl?.getValue()))}\n\n${protectedReason}`,
      locale,
      category: WaitReasonCategory.GateRejected,
      aiLabel: config.aiLabel,
    });
  }
  if (linkedIssue) {
    await kanbanPresenter
      .syncIssueLabels({
        repository: repo,
        issueNumber: linkedIssue.issueNumber,
        ...configuredBoardOption(config.board),
        status: failureStatus,
      })
      .catch(() => {});
    const detailSuffix =
      qualityGateDetail !== null
        ? `\n\n${m.qualityGateFailureDetail(
            qualityGateDetail.block,
            qualityGateDetail.truncated,
          )}`
        : protectedReason !== null
          ? `\n\n${protectedReason}`
          : extraNotice !== null
            ? `\n\n${extraNotice}`
            : "";
    await issuePresenter
      .postWaitComment(
        repo,
        linkedIssue.issueNumber,
        m.reviseErrorWaitReason(
          prNum.getValue(),
          m.runLogSuffix(ctx.runUrl?.getValue()),
        ) + detailSuffix,
        locale,
        WaitReasonCategory.ExecutionError,
        config.aiLabel,
        undefined,
        { pullRequestNumber: prNum.getValue() },
      )
      .catch(() => {});
  }
  return fail(
    err instanceof AppError ? err.code : ErrorCode.ExternalServiceError,
    errMsg,
  );
}
