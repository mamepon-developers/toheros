import { inject, injectable, optional } from "inversify";
import type { ClientPullRequestReviewDto } from "../../../../core/entities/dto/index.ts";
import {
  type ILogger,
  Logger,
} from "../../../../core/entities/utility/index.ts";
import {
  CountVo,
  FlagVo,
  IssueNumber,
  PullRequestReviewStateVo,
  TextVo,
} from "../../../../core/entities/vo/index.ts";
import type { IClientCheckRunApi } from "../../../client/interfaces/IClientCheckRunApi.ts";
import type { IClientPullRequestApi } from "../../../client/interfaces/IClientPullRequestApi.ts";
import { DI_TYPES } from "../../../DITypes.ts";
import type { ImplementContextDto } from "../../../handler/interfaces/IImplementHandler.ts";
import type { IBranchLogic } from "../../../logic/interfaces/IBranchLogic.ts";
import type { IKanbanLogic } from "../../../logic/interfaces/IKanbanLogic.ts";
import type { IPrMergeLogic } from "../../../logic/interfaces/IPrMergeLogic.ts";
import type { IStageContextLoader } from "../../interfaces/IStageContextLoader.ts";
import type { IIssueContextResolver } from "../../interfaces/shared/IIssueContextResolver.ts";
import type { IParentProjectContextLoader } from "../../interfaces/shared/IParentProjectContextLoader.ts";
import type { IRouterConfigSource } from "../../interfaces/shared/IRouterConfigSource.ts";
import type { ITrustPolicy } from "../../interfaces/shared/ITrustPolicy.ts";

/** implement ステージ（Prepare）のコンテキストを組み立てる。`detectReviewResume` は呼ばれた時のみ API を叩く。 */
@injectable()
export class ImplementContextLoader
  implements IStageContextLoader<ImplementContextDto>
{
  private readonly env: NodeJS.ProcessEnv;
  constructor(
    @inject(DI_TYPES.RouterConfigSource)
    private readonly configSource: IRouterConfigSource,
    @inject(DI_TYPES.IssueContextResolver)
    private readonly issueResolver: IIssueContextResolver,
    @inject(DI_TYPES.ParentProjectContextLoader)
    private readonly parentLoader: IParentProjectContextLoader,
    @inject(DI_TYPES.KanbanLogic) private readonly kanbanLogic: IKanbanLogic,
    @inject(DI_TYPES.BranchLogic) private readonly branchLogic: IBranchLogic,
    @inject(DI_TYPES.PrMergeLogic) private readonly prMergeLogic: IPrMergeLogic,
    @inject(DI_TYPES.TrustPolicy) private readonly trustPolicy: ITrustPolicy,
    @inject(DI_TYPES.ClientPullRequestApi)
    private readonly prApi: IClientPullRequestApi,
    @inject(DI_TYPES.ProcessEnv) env: NodeJS.ProcessEnv,
    // 任意: CheckRun API 未提供の環境でも動作させるため
    @inject(DI_TYPES.ClientCheckRunApi)
    @optional()
    private readonly checkRunApi?: IClientCheckRunApi,
    @inject(DI_TYPES.Logger)
    private readonly logger: ILogger = new Logger(),
  ) {
    this.env = env;
  }
  async load(): Promise<ImplementContextDto> {
    const repo = this.configSource.repo(),
      config = this.configSource.loadConfig(),
      ev = this.configSource.readEventPayload(),
      num = new IssueNumber(
        Number(
          this.env.STAGE_ISSUE_NUMBER || ev?.issue?.issueNumber.getValue(),
        ),
      ),
      triggerLabel =
        this.env.STAGE_TRIGGER_LABEL || ev?.label?.getValue() || "";
    const [{ dto, raw, fromEvent }, comments, defaultBranch] =
      await Promise.all([
        this.issueResolver.resolveTriggerIssue(repo, num, ev, triggerLabel),
        this.issueResolver.fetchTrustedIssueComments(repo, num),
        this.configSource.resolveDefaultBranch(repo, ev),
      ]);
    const h =
      !fromEvent || raw.hasParent?.getValue()
        ? await this.parentLoader.fetchHierarchy(repo, num)
        : null;
    const diffRepo = Boolean(h?.parent && !h.parent.repository.equals(repo));
    const parentEvents =
      h?.parent &&
      (this.kanbanLogic.needsEventsForDisambiguation(
        h.parent.labels.map((l) => l.getValue()),
      ) ||
        (!diffRepo && Boolean(h.parent.status && !h.parent.status.isGroup())))
        ? await this.issueResolver
            .fetchIssueEvents(h.parent.repository, h.parent.issueNumber)
            .catch(() => [])
        : undefined;
    const projectBranchExists =
      h?.parent && !diffRepo
        ? await this.prApi
            .branchExists(
              repo,
              this.branchLogic.expandPattern(
                config.branches.projectBase.getValue(),
                h.parent.issueNumber,
              ),
            )
            .catch(() => false)
        : false;
    const openPrCache = new Map<
        string,
        ReturnType<IClientPullRequestApi["findOpenByHead"]>
      >(),
      lookupOpenPr = (
        wb: Parameters<
          NonNullable<ImplementContextDto["detectReviewResume"]>
        >[0],
      ) => {
        const k = typeof wb?.getValue === "function" ? wb.getValue() : `${wb}`,
          cached = openPrCache.get(k);
        if (cached) return cached;
        const p = this.prApi.findOpenByHead(repo, wb);
        openPrCache.set(k, p);
        return p;
      };
    const detectReviewResume: NonNullable<
      ImplementContextDto["detectReviewResume"]
    > = async (workingBranch) => {
      const openPr = await lookupOpenPr(workingBranch);
      if (!openPr) return null;
      const prNum = openPr.pullRequestNumber;
      const trusted = <
        T extends { readonly user?: ClientPullRequestReviewDto["user"] },
      >(
        items: readonly T[],
      ) => this.trustPolicy.filterTrusted(repo, items, this.prApi);
      const [reviews, inlineComments, prComments] = await Promise.all([
        this.prApi.listReviews(repo, prNum).then(trusted),
        this.prApi.listReviewComments(repo, prNum).then(trusted),
        this.prApi.listComments(repo, prNum).then(trusted),
      ]);
      const selfApp = this.prApi.getSelfAppIdentity();
      if (!selfApp)
        this.logger.warn(
          "[implement] 自 App の識別子（GH_APP_ID / GH_APP_SLUG）を取得できません。REVISION_SUMMARY コメントは対応済みとみなさず、未対応扱いにします。",
        );
      // Check Run 取得失敗は修正ループを止めず、コメント判定へフォールバックする
      const checkRuns =
        openPr.headSha && this.checkRunApi
          ? await this.checkRunApi
              .listForRef(repo, openPr.headSha)
              .catch(() => [])
          : [];
      const targetReview = this.prMergeLogic.selectPendingRevisionReview({
        reviews,
        prComments,
        selfApp,
        checkRuns,
      });
      if (!targetReview) return null;
      const iteration = reviews.filter(
        (r) =>
          r.state?.equals(PullRequestReviewStateVo.ChangesRequested) &&
          !this.kanbanLogic.isBotLogin(r.user?.login, r.user?.type),
      ).length;
      return {
        pullRequestNumber: prNum,
        targetReview,
        inlineComments,
        reviewFeedbackMarkdown: new TextVo(
          this.prMergeLogic.formatReviewFeedback({
            reviews,
            inlineComments,
            targetReviewId: targetReview.id,
          }),
        ),
        iteration: new CountVo(iteration),
      };
    };
    return {
      issue: h?.parent
        ? { ...dto, parentInDifferentRepository: new FlagVo(diffRepo) }
        : dto,
      config,
      defaultBranch,
      parentIssueNumber: h?.parent?.issueNumber ?? null,
      parentLabels: h?.parent?.labels,
      parentEvents,
      projectBranchExists,
      issueComments: comments,
      commitAuthor: this.configSource.commitAuthor(),
      runUrl: this.configSource.runUrl(repo),
      artifactDir: this.env.STAGE_ARTIFACT_DIR?.trim() || undefined,
      reloadLatestIssue: async () => {
        const latest = (await this.issueResolver.fetchIssue(repo, num)).dto;
        return h?.parent
          ? { ...latest, parentInDifferentRepository: new FlagVo(diffRepo) }
          : latest;
      },
      reloadIssueBody: async () =>
        (await this.issueResolver.fetchIssue(repo, num)).dto.body.getValue(),
      detectReviewResume,
      detectOpenPullRequest: async (wb) =>
        (await lookupOpenPr(wb))?.pullRequestNumber ?? null,
    };
  }
}
