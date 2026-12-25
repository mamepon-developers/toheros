import { mkdirSync, writeFileSync } from "node:fs";
import { inject, injectable } from "inversify";
import {
  CLAUDE_DEFAULT_MODELS,
  CLAUDE_MAX_TURNS,
  CLAUDE_MAX_TURNS_TOOLLESS,
  CLAUDE_TOOLS_AGENT_WRITE,
  CLAUDE_TOOLS_JUDGE,
  CLAUDE_TOOLS_NONE,
  getMessages,
  MAX_COMMIT_DIFF_CHARS,
  MAX_REVIEW_DIFF_CHARS,
} from "../../../core/entities/constants/index.ts";
import {
  emptyRevisionSummary,
  filterRevisionReplies,
  type ImplementPrepareDto,
  type ImplementStageContextDto,
  type ImplementThinkOutputDto,
  parseAcceptanceCheckOutput,
  parseRevisionSummary,
  type RevisionSummaryDto,
  serializePatchArtifact,
  serializeRevisionSummary,
  serializeThinkResult,
  THINK_RESULT_SCHEMA_VERSION,
  type ThinkResultDto,
  unwrapParsed,
} from "../../../core/entities/dto/index.ts";
import {
  ErrorCode,
  fail,
  type LogicResult,
  ok,
} from "../../../core/entities/errors/index.ts";
import {
  buildClaudeUsageContext,
  formatPromptDiff,
  type IShellExecutor,
  isExemptAcceptanceCriterion,
  resolveImplementArtifactPaths,
  withoutTestCommand,
} from "../../../core/entities/utility/index.ts";
import {
  type CommitSha,
  CountVo,
  FlagVo,
  PositiveIntVo,
  stringifyWithVo,
  TemplateVariablesVo,
  TextVo,
  ThinkResultStatusVo,
} from "../../../core/entities/vo/index.ts";
import { DI_TYPES } from "../../DITypes.ts";
import type { IConfigLogic } from "../../logic/interfaces/IConfigLogic.ts";
import type { IExecutionProfileLogic } from "../../logic/interfaces/IExecutionProfileLogic.ts";
import type { IKanbanLogic } from "../../logic/interfaces/IKanbanLogic.ts";
import type { IRevisionLogic } from "../../logic/interfaces/IRevisionLogic.ts";
import type { IIssuePresenter } from "../../presenter/interfaces/IIssuePresenter.ts";
import type { IClaudeRepository } from "../../repository/interfaces/IClaudeRepository.ts";
import type { IGitWorkspace } from "../../workspace/interfaces/IGitWorkspace.ts";
import type {
  IImplementThinkHandler,
  ImplementContextDto,
} from "../interfaces/IImplementHandler.ts";

const optStr = (v?: TextVo | string): string | undefined =>
  v instanceof TextVo ? v.getValue() : v;

@injectable()
export class ImplementThinkHandler implements IImplementThinkHandler {
  constructor(
    @inject(DI_TYPES.ConfigLogic) private readonly configLogic: IConfigLogic,
    @inject(DI_TYPES.KanbanLogic) private readonly kanbanLogic: IKanbanLogic,
    @inject(DI_TYPES.RevisionLogic)
    private readonly revisionLogic: IRevisionLogic,
    @inject(DI_TYPES.ClaudeRepository)
    private readonly claudeRepo: IClaudeRepository,
    @inject(DI_TYPES.IssuePresenter)
    private readonly issuePresenter: IIssuePresenter,
    @inject(DI_TYPES.ShellExecutor) private readonly shell: IShellExecutor,
    @inject(DI_TYPES.GitWorkspace) private readonly git: IGitWorkspace,
    @inject(DI_TYPES.ExecutionProfileLogic)
    private readonly executionProfileLogic?: IExecutionProfileLogic,
  ) {}

  private persistEmptyOutput(
    baseSha: CommitSha,
    status: ThinkResultStatusVo,
    qualityGates: ThinkResultDto["qualityGates"],
    artifactDir?: string,
  ): LogicResult<ImplementThinkOutputDto> {
    const artifact = {
        baseSha,
        patch: new TextVo(""),
        changedFiles: [],
        modeChanges: [],
      },
      thinkResult: ThinkResultDto = {
        schemaVersion: new PositiveIntVo(THINK_RESULT_SCHEMA_VERSION),
        status,
        qualityGates,
        acceptanceCriteria: [],
      },
      resultJson = serializeThinkResult(thinkResult);
    if (artifactDir) {
      const p = resolveImplementArtifactPaths(artifactDir);
      mkdirSync(artifactDir, { recursive: true });
      writeFileSync(p.patchPath, serializePatchArtifact(artifact), "utf8");
      writeFileSync(p.thinkResultPath, resultJson, "utf8");
    }
    return ok(ErrorCode.Success, {
      artifact,
      thinkResult,
      resultJson: new TextVo(resultJson),
    });
  }

  async think(
    ctx: ImplementContextDto | ImplementStageContextDto,
    prepared: ImplementPrepareDto,
  ): Promise<LogicResult<ImplementThinkOutputDto>> {
    const { issue, config } = ctx,
      locale = config.locale.getValue(),
      m = getMessages(locale),
      num = issue.issueNumber,
      anth = config.anthropic,
      cwd = optStr(ctx.cwd),
      artifactDir = optStr(ctx.artifactDir);
    try {
      if (!prepared.baseSha) throw new Error("Missing baseSha from prepare.");
      // 3-job 分離時、待機中に先行 Run が既にリモート作業ブランチを更新済みなら Claude 推論を省略する。
      if (artifactDir && prepared.workingBranch) {
        const currentRemote = this.git.remoteBranchSha(prepared.workingBranch, {
          cwd,
        });
        const remoteAdvanced = prepared.expectedRemote
          ? currentRemote !== null &&
            !currentRemote.equals(prepared.expectedRemote)
          : currentRemote !== null && !currentRemote.equals(prepared.baseSha);
        if (remoteAdvanced) {
          return this.persistEmptyOutput(
            prepared.baseSha,
            ThinkResultStatusVo.Success,
            [],
            artifactDir,
          );
        }
      }
      this.shell.setupPackageManager(
        {
          packageManager: config.packageManager.getValue(),
          commands: config.commands,
        },
        { cwd },
      );
      const humanComments = this.kanbanLogic.formatHumanIssueComments(
          ctx.issueComments ?? [],
          undefined,
          locale,
        ),
        resume = prepared.resume,
        reviewSection = resume
          ? m.implementResumeReviewSection(
              resume.pullRequestNumber.getValue(),
              resume.reviewFeedbackMarkdown.getValue() || m.noFeedbackBody,
              prepared.resumeDiff.getValue() || m.noDiff,
            )
          : "";
      let agentErr: unknown = null;
      const decisionEnabled =
          config.guardrails?.decision?.enabled?.getValue() ?? true,
        hasDecideSignal = Boolean(
          prepared.decidedFromGate?.getValue() || prepared.decidedTaskCategory,
        ),
        profile =
          this.executionProfileLogic && decisionEnabled && hasDecideSignal
            ? this.executionProfileLogic.resolveImplementProfile({
                taskCategory: prepared.decidedTaskCategory ?? null,
                candidatePaths: prepared.decidedCandidatePaths,
                impact: prepared.decidedImpact ?? issue.impact ?? null,
                severity: prepared.decidedSeverity ?? issue.severity ?? null,
                isRetry: new FlagVo(prepared.resume !== null),
                routingEnabled: new FlagVo(true),
                configuredModel: anth?.models?.implementer ?? null,
                configuredEffort: anth?.efforts?.implementer ?? null,
              })
            : null,
        resolvedMaxTurns = profile
          ? profile.maxTurns
          : new PositiveIntVo(CLAUDE_MAX_TURNS.IMPLEMENTER),
        resolvedModel = profile
          ? new TextVo(profile.model.getValue())
          : new TextVo(
              anth?.models?.implementer?.getValue() ??
                CLAUDE_DEFAULT_MODELS.implementer,
            ),
        resolvedEffort = profile?.effort.getValue()
          ? profile.effort
          : anth?.efforts?.implementer;
      try {
        await this.claudeRepo.runAgent({
          promptFileName: new TextVo("implementer.md"),
          usageContext: buildClaudeUsageContext({
            stage: "Implement",
            issue: ctx.issue.issueNumber,
            parentIssue: ctx.parentIssueNumber,
            pullRequest:
              prepared.resume?.pullRequestNumber ?? prepared.pullRequestNumber,
          }),
          allowedTools: new TextVo(CLAUDE_TOOLS_AGENT_WRITE),
          maxTurns: resolvedMaxTurns,
          model: resolvedModel,
          effort: resolvedEffort,
          maxBudgetUsd: anth?.maxBudgetUsd?.implementer,
          oidcConfig: anth?.oidc,
          cwd: cwd !== undefined ? new TextVo(cwd) : undefined,
          variables: TemplateVariablesVo.fromPlain({
            ISSUE_NUMBER: num.getValue(),
            ISSUE_TITLE: issue.title.getValue(),
            ISSUE_BODY: issue.body.getValue(),
            HUMAN_COMMENTS: humanComments,
            REVIEW_FEEDBACK_SECTION: reviewSection,
            CHANGED_FILE_BUNDLE: prepared.fileBundle?.getValue() ?? "",
            REPO_CONFIG_JSON:
              this.configLogic.buildPromptRepoConfigJson(config),
            CMD_LINT: config.commands.lint.getValue(),
            CMD_TYPECHECK: config.commands.typecheck.getValue(),
            CMD_BUILD: config.commands.build.getValue(),
            CMD_TEST: config.commands.test.getValue(),
            OUTPUT_LANGUAGE: config.language.getValue(),
          }),
        });
      } catch (e) {
        agentErr = e;
      }
      let gateErr: unknown = null;
      try {
        this.shell.runQualityGates(withoutTestCommand(config.commands), {
          restoreFormatterChanges: true,
          cwd,
        });
      } catch (e) {
        gateErr = e;
      }
      if (!this.git.hasUncommittedChanges({ cwd })) {
        if (agentErr !== null) throw agentErr;
        if (gateErr !== null) throw gateErr;
        return this.persistEmptyOutput(
          prepared.baseSha,
          ThinkResultStatusVo.Wait,
          [{ name: new TextVo("quality-gates"), passed: new FlagVo(true) }],
          artifactDir,
        );
      }
      const artifact = this.git.exportPatch(prepared.baseSha, { cwd }),
        patchSlice = formatPromptDiff(
          artifact.patch.getValue(),
          MAX_COMMIT_DIFF_CHARS,
        ),
        currentIssueBodyStr = prepared.currentIssueBody.getValue(),
        unchecked =
          this.issuePresenter.extractUncheckedChecklist(currentIssueBodyStr),
        exemptSet = new Set(
          unchecked
            .filter((i) =>
              isExemptAcceptanceCriterion(
                i.text.getValue(),
                i.details.getValue(),
              ),
            )
            .map((i) => i.index.getValue()),
        ),
        activeUnchecked = unchecked.filter(
          (i) => !exemptSet.has(i.index.getValue()),
        );
      let verifiedIndices: number[] = [],
        unmetIndices: number[] = [];
      if (activeUnchecked.length > 0 && gateErr === null && agentErr === null) {
        // レイヤー 3（Decision）有効時はツール無し・1 ターンで検収する。
        const decisionEnabled = config.guardrails.decision.enabled.getValue(),
          checkerTools = decisionEnabled
            ? CLAUDE_TOOLS_NONE
            : CLAUDE_TOOLS_JUDGE,
          checkerMaxTurns = decisionEnabled
            ? CLAUDE_MAX_TURNS_TOOLLESS
            : CLAUDE_MAX_TURNS.ACCEPTANCE_CHECKER;
        // 再開時の先行コミットも検収対象にするため、ベースブランチ対比の累積差分を渡す。
        const implementedDiff = formatPromptDiff(
          prepared.baseBranch
            ? this.git.diffWorkingTreeAgainst(prepared.baseBranch, { cwd })
            : artifact.patch.getValue(),
          MAX_REVIEW_DIFF_CHARS,
        );
        try {
          const checkRaw = await this.claudeRepo.runJson<unknown>({
            promptFileName: new TextVo("acceptance-checker.md"),
            usageContext: buildClaudeUsageContext({
              stage: "Implement",
              issue: ctx.issue.issueNumber,
              parentIssue: ctx.parentIssueNumber,
              pullRequest:
                prepared.resume?.pullRequestNumber ??
                prepared.pullRequestNumber,
            }),
            tools: new TextVo(checkerTools),
            allowedTools: new TextVo(checkerTools),
            maxTurns: new PositiveIntVo(checkerMaxTurns),
            model: new TextVo(
              anth?.models?.acceptanceChecker?.getValue() ??
                CLAUDE_DEFAULT_MODELS.acceptanceChecker,
            ),
            effort: anth?.efforts?.acceptanceChecker,
            maxBudgetUsd: anth?.maxBudgetUsd?.acceptanceChecker,
            oidcConfig: anth?.oidc,
            cwd: cwd !== undefined ? new TextVo(cwd) : undefined,
            variables: TemplateVariablesVo.fromPlain({
              ISSUE_NUMBER: num.getValue(),
              ISSUE_TITLE: issue.title.getValue(),
              ISSUE_BODY: currentIssueBodyStr,
              HUMAN_COMMENTS: humanComments,
              CHECKLIST_ITEMS_JSON: stringifyWithVo(activeUnchecked),
              QUALITY_GATES_STATUS: m.allQualityGatesPassed,
              IMPLEMENTED_DIFF: implementedDiff,
              OUTPUT_LANGUAGE: config.language.getValue(),
            }),
          });
          const hasAcceptancePayload =
              typeof checkRaw === "object" &&
              checkRaw !== null &&
              ("verified_indices" in checkRaw ||
                "unmet_required_indices" in checkRaw),
            check = unwrapParsed(parseAcceptanceCheckOutput(checkRaw)),
            activeIndexSet = new Set(
              activeUnchecked.map((i) => i.index.getValue()),
            ),
            explicitUnmet = check.unmetRequiredIndices
              .map((n) => n.getValue())
              .filter((idx) => activeIndexSet.has(idx)),
            explicitUnmetSet = new Set(explicitUnmet),
            rawVerified = check.verifiedIndices
              .map((n) => n.getValue())
              .filter(
                (idx) => activeIndexSet.has(idx) && !explicitUnmetSet.has(idx),
              ),
            rawVerifiedSet = new Set(rawVerified),
            unverifiedActive = hasAcceptancePayload
              ? activeUnchecked
                  .map((i) => i.index.getValue())
                  .filter(
                    (idx) =>
                      !rawVerifiedSet.has(idx) || explicitUnmetSet.has(idx),
                  )
              : [];
          verifiedIndices = rawVerified;
          unmetIndices =
            explicitUnmet.length > 0 ? explicitUnmet : unverifiedActive;
        } catch (e) {
          agentErr = e;
        }
      }
      let revisionSummary: RevisionSummaryDto | null = null;
      if (
        resume &&
        unmetIndices.length === 0 &&
        gateErr === null &&
        agentErr === null
      ) {
        const targets = this.revisionLogic.selectRevisionReplyTargetComments(
          resume.inlineComments,
          resume.targetReview.id,
        );
        const sumOut = await this.claudeRepo
          .runJson<unknown>({
            promptFileName: new TextVo("revision-summarizer.md"),
            usageContext: buildClaudeUsageContext({
              stage: "Implement",
              issue: ctx.issue.issueNumber,
              parentIssue: ctx.parentIssueNumber,
              pullRequest:
                prepared.resume?.pullRequestNumber ??
                prepared.pullRequestNumber,
            }),
            tools: new TextVo(CLAUDE_TOOLS_NONE),
            maxTurns: new PositiveIntVo(CLAUDE_MAX_TURNS_TOOLLESS),
            model: new TextVo(
              anth?.models?.revisionSummarizer?.getValue() ??
                CLAUDE_DEFAULT_MODELS.revisionSummarizer,
            ),
            effort: anth?.efforts?.revisionSummarizer,
            maxBudgetUsd: anth?.maxBudgetUsd?.revisionSummarizer,
            oidcConfig: anth?.oidc,
            cwd: cwd !== undefined ? new TextVo(cwd) : undefined,
            variables: TemplateVariablesVo.fromPlain({
              PR_NUMBER: resume.pullRequestNumber.getValue(),
              ITERATION: resume.iteration.getValue(),
              MAX_ITERATIONS: config.guardrails.maxReviewIterations.getValue(),
              REVIEW_FEEDBACK_MARKDOWN:
                resume.reviewFeedbackMarkdown.getValue() || m.noFeedbackBody,
              REPLY_TARGET_COMMENTS_JSON: JSON.stringify(
                targets.map((c) => ({
                  id: c.id.getValue(),
                  path: c.path.getValue(),
                  line:
                    c.line?.getValue() ?? c.originalLine?.getValue() ?? null,
                  body: c.body.getValue(),
                })),
              ),
              REVISION_DIFF: patchSlice,
              OUTPUT_LANGUAGE: config.language.getValue(),
            }),
          })
          .then((raw) =>
            filterRevisionReplies(
              unwrapParsed(parseRevisionSummary(raw)),
              targets.map((c) => c.id.getValue()),
            ),
          )
          .catch((): RevisionSummaryDto => emptyRevisionSummary());
        revisionSummary = sumOut;
      }
      const vSet = new Set(verifiedIndices),
        uSet = new Set(unmetIndices),
        isEmptyPatch =
          artifact.changedFiles.length === 0 &&
          artifact.patch.getValue().trim() === "",
        status =
          gateErr !== null || agentErr !== null
            ? ThinkResultStatusVo.Failed
            : unmetIndices.length > 0 || isEmptyPatch
              ? ThinkResultStatusVo.Wait
              : ThinkResultStatusVo.Success,
        thinkResult: ThinkResultDto = {
          schemaVersion: new PositiveIntVo(THINK_RESULT_SCHEMA_VERSION),
          status,
          qualityGates: [
            {
              name: new TextVo("quality-gates"),
              passed: new FlagVo(gateErr === null),
            },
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
        resultJson = serializeThinkResult(thinkResult),
        qualityGateErrorMessage =
          gateErr === null
            ? null
            : gateErr instanceof Error
              ? gateErr.message
              : String(gateErr),
        agentErrorMessage =
          agentErr === null
            ? null
            : agentErr instanceof Error
              ? agentErr.message
              : String(agentErr);
      if (artifactDir) {
        mkdirSync(artifactDir, { recursive: true });
        const paths = resolveImplementArtifactPaths(artifactDir);
        writeFileSync(
          paths.patchPath,
          serializePatchArtifact(artifact, {
            verifiedChecklistIndices: verifiedIndices,
            unmetRequiredIndices: unmetIndices,
            qualityGateErrorMessage,
            agentErrorMessage,
            revisionSummary: revisionSummary
              ? serializeRevisionSummary(revisionSummary)
              : null,
          }),
          "utf8",
        );
        writeFileSync(paths.thinkResultPath, resultJson, "utf8");
      }
      return ok(ErrorCode.Success, {
        artifact,
        thinkResult,
        resultJson: new TextVo(resultJson),
        verifiedChecklistIndices: verifiedIndices.map((n) => new CountVo(n)),
        unmetRequiredIndices: unmetIndices.map((n) => new CountVo(n)),
        qualityGateErrorMessage:
          qualityGateErrorMessage !== null
            ? new TextVo(qualityGateErrorMessage)
            : null,
        agentErrorMessage:
          agentErrorMessage !== null ? new TextVo(agentErrorMessage) : null,
        revisionSummary,
      });
    } catch (err) {
      return fail(
        ErrorCode.ExternalServiceError,
        err instanceof Error ? err.message : String(err),
      );
    }
  }
}
