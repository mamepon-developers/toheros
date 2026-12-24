import { inject, injectable, optional } from "inversify";
import {
  CLAUDE_DEFAULT_MODELS,
  CLAUDE_MAX_TURNS,
  CLAUDE_TOOLS_READONLY,
  getMessages,
  LABEL_AI_DISCOVERED,
  RECENT_ISSUES_DISCOVERY_LIMIT,
} from "../../../core/entities/constants/index.ts";
import { WaitReasonCategory } from "../../../core/entities/constants/WaitReasonConst.ts";
import {
  type CrossRepoParentTargetDto,
  type DeployAndDiscoverResultDto,
  type ParentDiscoveryStateDto,
  parseIssueDiscovererOutput,
  type ReachedDiscoveryLimitDto,
  type ToherosConfigDto,
} from "../../../core/entities/dto/index.ts";
import {
  AppError,
  ErrorCode,
  fail,
  type LogicResult,
  ok,
} from "../../../core/entities/errors/index.ts";
import {
  type ILogger,
  type IShellExecutor,
  Logger,
  shellQuote,
  toCountVo,
  toFlagVo,
  withPrivateTempFiles,
} from "../../../core/entities/utility/index.ts";
import {
  BodyVo,
  ChildDiscoveryRejectionVo,
  CountVo,
  type IssueNumber,
  ItemStateVo,
  PositiveIntVo,
  type RepositorySlug,
  TemplateVariablesVo,
  TextVo,
} from "../../../core/entities/vo/index.ts";
import { DI_TYPES } from "../../DITypes.ts";
import type { IConfigLogic } from "../../logic/interfaces/IConfigLogic.ts";
import type { IDiscoveryLogic } from "../../logic/interfaces/IDiscoveryLogic.ts";
import type { IParentAggregationLogic } from "../../logic/interfaces/IParentAggregationLogic.ts";
import type { IStateTransitionLogic } from "../../logic/interfaces/IStateTransitionLogic.ts";
import type { IActionOutputPresenter } from "../../presenter/interfaces/IActionOutputPresenter.ts";
import type { IIssuePresenter } from "../../presenter/interfaces/IIssuePresenter.ts";
import type { IKanbanPresenter } from "../../presenter/interfaces/IKanbanPresenter.ts";
import type { IClaudeRepository } from "../../repository/interfaces/IClaudeRepository.ts";
import type {
  DeployAndDiscoverContextDto,
  IDeployAndDiscoverHandler,
} from "../interfaces/IDeployAndDiscoverHandler.ts";
import { configuredBoardOption } from "./configuredBoardOption.ts";

@injectable()
export class DeployAndDiscoverHandler implements IDeployAndDiscoverHandler {
  constructor(
    @inject(DI_TYPES.ConfigLogic) private readonly configLogic: IConfigLogic,
    @inject(DI_TYPES.DiscoveryLogic)
    private readonly discoveryLogic: IDiscoveryLogic,
    @inject(DI_TYPES.ClaudeRepository)
    private readonly claudeRepo: IClaudeRepository,
    @inject(DI_TYPES.IssuePresenter)
    private readonly issuePresenter: IIssuePresenter,
    @inject(DI_TYPES.KanbanPresenter)
    private readonly kanbanPresenter: IKanbanPresenter,
    @inject(DI_TYPES.ShellExecutor) private readonly shell: IShellExecutor,
    @inject(DI_TYPES.StateTransitionLogic)
    private readonly stateTransition: IStateTransitionLogic,
    @inject(DI_TYPES.ParentAggregationLogic)
    private readonly parentAggregationLogic: IParentAggregationLogic,
    @inject(DI_TYPES.Logger)
    private readonly logger: ILogger = new Logger(),
    @inject(DI_TYPES.ActionOutputPresenter)
    @optional()
    private readonly actionOutputs?: IActionOutputPresenter,
  ) {}
  async handle(
    ctx: DeployAndDiscoverContextDto,
  ): Promise<LogicResult<DeployAndDiscoverResultDto>> {
    const { repository: repo, config } = ctx,
      locale = config.locale.getValue(),
      msg = getMessages(locale),
      releasedIssueNumbers: IssueNumber[] = [];
    const skippedStaleIssueNumbers: IssueNumber[] = [];
    const crossRepoParentTargets: CrossRepoParentTargetDto[] = [];
    const seenCrossParents = new Set<string>();
    const advancedParentCount = 0;
    if (!ctx.discoverOnly && !ctx.skipDeployVerification) {
      try {
        // smoke test / build は AI がマージしたコードを実行するため、トークン・デプロイ鍵を除去した環境で実行する。
        if (config.commands.smokeTest.getValue().trim())
          this.shell.runUntrusted(config.commands.smokeTest.getValue(), {
            cwd: ctx.cwd,
          });
        else {
          this.shell.setupPackageManager(
            {
              packageManager: config.packageManager.getValue(),
              commands: config.commands,
            },
            { cwd: ctx.cwd },
          );
          if (config.commands.build.getValue().trim())
            this.shell.runUntrusted(config.commands.build.getValue(), {
              cwd: ctx.cwd,
            });
        }
        if (ctx.sshDeploy) {
          const ssh = ctx.sshDeploy,
            knownHosts = ssh.knownHosts?.getValue();
          if (!knownHosts)
            this.logger.warn(
              "DEPLOY_SSH_KNOWN_HOSTS is not set; the deploy host key is not verified (StrictHostKeyChecking=accept-new). Register the host key to prevent MITM.",
            );
          // 鍵ファイルは ssh 実行中だけ存在させ、後続の AI 実行（issue-discoverer 等）から読めないようにする。
          withPrivateTempFiles(
            { key: ssh.privateKey.getValue(), known_hosts: knownHosts },
            (paths) => {
              const hostKeyOpts = paths.known_hosts
                ? `-o StrictHostKeyChecking=yes -o UserKnownHostsFile=${shellQuote(paths.known_hosts)}`
                : "-o StrictHostKeyChecking=accept-new";
              this.shell.run(
                `ssh -i ${shellQuote(paths.key ?? "")} -o IdentitiesOnly=yes -o BatchMode=yes ${hostKeyOpts} ${shellQuote(`${ssh.user?.getValue() || "ubuntu"}@${ssh.host.getValue()}`)} ${shellQuote(ssh.command.getValue())}`,
                { cwd: ctx.cwd },
              );
            },
          );
        }
        for (const target of ctx.releaseTargets) {
          // 書き込み直前に最新状態を再読込し、既にクローズ済みなら非破壊でスキップする。
          const latest = ctx.loadLatestIssue
            ? await ctx.loadLatestIssue(target.issueNumber).catch(() => null)
            : null;
          if (latest?.state.equals(ItemStateVo.Closed)) {
            skippedStaleIssueNumbers.push(target.issueNumber);
            continue;
          }
          const terminalStatus =
            this.parentAggregationLogic.resolveTerminalStatus({
              currentLabels: latest?.labels ?? [],
              issueBody: latest?.body,
            });
          await this.issuePresenter.postComment(
            repo,
            target.issueNumber,
            msg.releaseDeploySuccessComment,
          );
          await this.kanbanPresenter.syncIssueLabels({
            repository: repo,
            issueNumber: target.issueNumber,
            ...configuredBoardOption(config.board),
            status: terminalStatus,
          });
          await this.issuePresenter.closeIssue(repo, target.issueNumber);
          releasedIssueNumbers.push(target.issueNumber);
          if (ctx.loadCrossRepoParentTarget) {
            const cross = await ctx
              .loadCrossRepoParentTarget(target.issueNumber)
              .catch(() => null);
            if (cross) {
              const key = `${cross.parentRepository.getValue().toLowerCase()}#${cross.parentIssueNumber.getValue()}`;
              if (!seenCrossParents.has(key)) {
                seenCrossParents.add(key);
                crossRepoParentTargets.push(cross);
              }
            }
          }
        }
      } catch (err) {
        const waitStatus =
          this.stateTransition.resolveFailureStatus("deploy-and-loop");
        for (const target of ctx.releaseTargets) {
          await this.kanbanPresenter
            .syncIssueLabels({
              repository: repo,
              issueNumber: target.issueNumber,
              ...configuredBoardOption(config.board),
              status: waitStatus,
            })
            .catch(() => {});
          await this.issuePresenter
            .postWaitComment(
              repo,
              target.issueNumber,
              msg.releaseDeployErrorWaitReason(msg.runLogSuffix(ctx.runUrl)),
              locale,
              WaitReasonCategory.ExecutionError,
              config.aiLabel,
            )
            .catch(() => {});
        }
        return fail(
          ErrorCode.ExternalServiceError,
          err instanceof Error ? err.message : String(err),
        );
      }
    }
    const finish = (
      discoveredIssueNumber: IssueNumber | null,
    ): LogicResult<DeployAndDiscoverResultDto> =>
      ok(ErrorCode.Success, {
        releasedIssueNumbers,
        advancedParentCount: new CountVo(advancedParentCount),
        skippedStaleIssueNumbers,
        ...(crossRepoParentTargets.length > 0
          ? { crossRepoParentTargets }
          : {}),
        discoveredIssueNumber,
      });
    const discoverOnlyVo = toFlagVo(ctx.discoverOnly, false),
      releasedCountVo = toCountVo(releasedIssueNumbers.length),
      mergeTriggerVo =
        ctx.mergeTriggerMatched !== undefined
          ? toFlagVo(ctx.mergeTriggerMatched, false)
          : undefined;
    const hasDiscoveryQuota = (openAiBacklogCount: number): boolean =>
      this.discoveryLogic.evaluateDiscoveryQuota({
        loopConfig: config.loop,
        openAiBacklogCount: toCountVo(openAiBacklogCount),
        discoverOnly: discoverOnlyVo,
        releasedCount: releasedCountVo,
        ...(mergeTriggerVo !== undefined
          ? { mergeTriggerMatched: mergeTriggerVo }
          : {}),
      }).shouldDiscover;
    const hasDiscoveryTrigger = (): boolean =>
      this.discoveryLogic.evaluateDiscoveryQuota({
        loopConfig: {
          ...config.loop,
          maxOpenAiBacklogIssues: new CountVo(1),
        },
        openAiBacklogCount: new CountVo(0),
        discoverOnly: discoverOnlyVo,
        releasedCount: releasedCountVo,
        ...(mergeTriggerVo !== undefined
          ? { mergeTriggerMatched: mergeTriggerVo }
          : {}),
      }).shouldDiscover;
    const target = this.discoveryLogic.resolveDiscoveryTargetRepository(
        config.repositories,
        repo,
      ),
      toParent = !target.equals(repo),
      skipOnAccessError = (err: unknown) => {
        this.reportParentAccessError(err, target, ctx);
        return finish(null);
      };
    // 親が起票先の場合は、まず上限値に依らない起動条件だけを確認し、満たさなければ親を読まない。
    if (
      toParent
        ? !hasDiscoveryTrigger()
        : !hasDiscoveryQuota(ctx.openAiBacklogCount)
    )
      return finish(null);
    let applyAiLabel = true;
    let parentConfig: ToherosConfigDto | null = null;
    let parentState: ParentDiscoveryStateDto | undefined;
    let openPerChildCount = 0;
    let openTotalCount = 0;
    const evaluateParentQuota = () =>
      this.discoveryLogic.evaluateParentDiscoveryQuota({
        childMaxOpenIssues: config.loop.maxOpenAiBacklogIssues,
        parentDiscoveredFromChildren: parentConfig?.loop.discoveredFromChildren,
        openPerChildCount: toCountVo(openPerChildCount),
        openTotalCount: toCountVo(openTotalCount),
      });
    if (toParent) {
      if (!ctx.loadParentConfig)
        throw new AppError(
          ErrorCode.InternalError,
          "loadParentConfig is not provided.",
        );
      parentConfig = await ctx.loadParentConfig().catch(() => null);
      const acceptance = this.discoveryLogic.evaluateChildDiscoveryAcceptance(
        parentConfig,
        repo,
      );
      if (acceptance.rejection !== null) {
        this.reportParentRejection(acceptance.rejection, target, ctx);
        return finish(null);
      }
      applyAiLabel = acceptance.applyAiLabel.getValue();
      if (!ctx.loadParentDiscoveryState)
        throw new AppError(
          ErrorCode.InternalError,
          "loadParentDiscoveryState is not provided.",
        );
      try {
        parentState = await ctx.loadParentDiscoveryState();
      } catch (err) {
        return skipOnAccessError(err);
      }
      openPerChildCount = parentState.openDiscoveredCount.getValue();
      openTotalCount =
        parentState.openTotalDiscoveredCount?.getValue() ?? openPerChildCount;
      const initialQuota = evaluateParentQuota();
      if (!initialQuota.canCreate.getValue()) {
        this.reportParentQuotaReached(initialQuota.reachedLimits, target, ctx);
        return finish(null);
      }
    }
    const existingTitles = parentState
      ? parentState.openIssueTitles
          .slice(0, RECENT_ISSUES_DISCOVERY_LIMIT)
          .map((t) => t.getValue())
      : ctx.recentIssueTitles;
    const discoveryRaw = await this.claudeRepo.runJson<unknown>({
      promptFileName: new TextVo("issue-discoverer.md"),
      tools: new TextVo(CLAUDE_TOOLS_READONLY),
      allowedTools: new TextVo(CLAUDE_TOOLS_READONLY),
      maxTurns: new PositiveIntVo(CLAUDE_MAX_TURNS.ISSUE_DISCOVERER),
      model: new TextVo(
        config.anthropic?.models?.issueDiscoverer?.getValue() ??
          CLAUDE_DEFAULT_MODELS.issueDiscoverer,
      ),
      effort: config.anthropic?.efforts?.issueDiscoverer,
      maxBudgetUsd: config.anthropic?.maxBudgetUsd?.issueDiscoverer,
      oidcConfig: config.anthropic?.oidc,
      cwd: ctx.cwd !== undefined ? new TextVo(ctx.cwd) : undefined,
      variables: TemplateVariablesVo.fromPlain({
        FOCUS_AREAS:
          config.loop.focusAreas.map((a) => a.getValue()).join(", ") ||
          msg.discoveryDefaultFocusAreas,
        REPO_CONFIG_JSON: this.configLogic.buildPromptRepoConfigJson(config),
        RECENT_ISSUES_LIST:
          existingTitles.map((t) => `- ${t}`).join("\n") || msg.none,
        MERGED_PR_CONTEXT: ctx.mergedPrSummary?.trim() || msg.none,
        OUTPUT_LANGUAGE: config.language.getValue(),
      }),
    });
    const parsedDiscovery = parseIssueDiscovererOutput(discoveryRaw),
      discData = parsedDiscovery.success ? parsedDiscovery.data : undefined,
      shouldCreate = discData ? discData.shouldCreate.getValue() : false,
      newTitle = discData?.title?.getValue().trim() ?? "";
    if (!toParent) {
      if (!shouldCreate || !newTitle) return finish(null);
      const created = await this.issuePresenter.createIssue(target, {
        title: newTitle,
        body: "",
        labels: [config.aiLabel, LABEL_AI_DISCOVERED],
      });
      return finish(created.issueNumber);
    }
    if (!shouldCreate || !discData || discData.titles.length === 0)
      return finish(null);
    const knownParentTitles: TextVo[] = [
      ...(parentState?.openIssueTitles ?? []),
    ];
    let firstCreated: IssueNumber | null = null;
    for (const candidate of discData.titles) {
      const candidateTitle = candidate.getValue().trim();
      if (
        !candidateTitle ||
        this.discoveryLogic.isDuplicateIssueTitle(candidate, knownParentTitles)
      )
        continue;
      const stepQuota = evaluateParentQuota();
      if (!stepQuota.canCreate.getValue()) {
        this.reportParentQuotaReached(stepQuota.reachedLimits, target, ctx);
        break;
      }
      try {
        const created = await this.issuePresenter.createIssue(target, {
          title: candidateTitle,
          body: this.discoveryLogic.buildDiscoveredIssueBody(
            new BodyVo(""),
            repo,
          ),
          labels: applyAiLabel
            ? [config.aiLabel, LABEL_AI_DISCOVERED]
            : [LABEL_AI_DISCOVERED],
        });
        firstCreated ??= created.issueNumber;
        openPerChildCount += 1;
        openTotalCount += 1;
        knownParentTitles.push(new TextVo(candidateTitle));
      } catch (err) {
        return skipOnAccessError(err);
      }
    }
    return finish(firstCreated);
  }

  /** 上限に達して親への起票を行わない場合、到達したすべての上限（名前・上限値・現在の件数）を警告と Job Summary に出力する。 */
  private reportParentQuotaReached(
    reachedLimits: readonly ReachedDiscoveryLimitDto[],
    parent: RepositorySlug,
    ctx: DeployAndDiscoverContextDto,
  ): void {
    const msg = getMessages(ctx.config.locale.getValue()),
      summary = reachedLimits
        .map((l) =>
          msg.discoveryParentQuotaLimitItem(
            l.name.getValue(),
            l.limit.getValue(),
            l.currentCount.getValue(),
          ),
        )
        .join(", "),
      message = msg.discoveryParentQuotaReached(
        parent.getValue(),
        ctx.repository.getValue(),
        summary,
      );
    this.writeParentSkipNotice(message, ctx);
  }

  /** 親の設定による起票拒否（未登録 / 設定を読めない）を警告と Job Summary に出力する。 */
  private reportParentRejection(
    rejection: ChildDiscoveryRejectionVo,
    parent: RepositorySlug,
    ctx: DeployAndDiscoverContextDto,
  ): void {
    const msg = getMessages(ctx.config.locale.getValue()),
      message = rejection.equals(ChildDiscoveryRejectionVo.Unregistered)
        ? msg.discoveryParentChildUnregistered(
            parent.getValue(),
            ctx.repository.getValue(),
          )
        : msg.discoveryParentConfigUnreadable(
            parent.getValue(),
            ctx.repository.getValue(),
          );
    this.writeParentSkipNotice(message, ctx);
  }

  /**
   * 親の読み取り・起票の権限エラーを警告と Job Summary に出力する。
   * それ以外のエラーは、API の応答本文や `cause` を含まない `AppError` に置き換えて送出する。
   */
  private reportParentAccessError(
    err: unknown,
    parent: RepositorySlug,
    ctx: DeployAndDiscoverContextDto,
  ): void {
    if (
      !(err instanceof AppError) ||
      (err.code !== ErrorCode.Unauthorized && err.code !== ErrorCode.NotFound)
    )
      throw new AppError(
        ErrorCode.ExternalServiceError,
        `Parent discovery operation failed: ${parent.getValue()}`,
      );
    const message = getMessages(
      ctx.config.locale.getValue(),
    ).discoveryParentAccessDenied(
      parent.getValue(),
      ctx.repository.getValue(),
      err.code,
    );
    this.writeParentSkipNotice(message, ctx);
  }

  private writeParentSkipNotice(
    message: string,
    ctx: DeployAndDiscoverContextDto,
  ): void {
    this.logger.warn(message);
    if (
      this.actionOutputs &&
      ctx.stepSummaryFilePath !== null &&
      ctx.stepSummaryFilePath !== undefined
    ) {
      this.actionOutputs.writeStepSummary(
        `${message}\n`,
        ctx.stepSummaryFilePath,
      );
    }
  }
}
