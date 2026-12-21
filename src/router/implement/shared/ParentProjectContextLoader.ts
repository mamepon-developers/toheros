import { inject, injectable, optional } from "inversify";
import type {
  AdvanceParentProjectContextDto,
  AiLoopConfigDto,
  ClientEventPayloadDto,
  ClientIssueDto,
  CrossRepoParentTargetDto,
  IssueContextDto,
} from "../../../../core/entities/dto/index.ts";
import {
  type BranchName,
  IssueNumber,
  RepositorySlug,
  TrackerScopeVo,
} from "../../../../core/entities/vo/index.ts";
import type { IClientIssueApi } from "../../../client/interfaces/IClientIssueApi.ts";
import type { IClientPullRequestApi } from "../../../client/interfaces/IClientPullRequestApi.ts";
import { DI_TYPES } from "../../../DITypes.ts";
import type { IBranchLogic } from "../../../logic/interfaces/IBranchLogic.ts";
import type { IKanbanLogic } from "../../../logic/interfaces/IKanbanLogic.ts";
import type { IIssueContextResolver } from "../../interfaces/shared/IIssueContextResolver.ts";
import type {
  IParentProjectContextLoader,
  ParentHierarchy,
} from "../../interfaces/shared/IParentProjectContextLoader.ts";
import type { IRouterConfigSource } from "../../interfaces/shared/IRouterConfigSource.ts";
import {
  hydrateSyncedSubIssues,
  resolveCrossRepoParentOrMarker,
} from "./SyncHierarchyHelper.ts";

@injectable()
export class ParentProjectContextLoader implements IParentProjectContextLoader {
  private readonly env: NodeJS.ProcessEnv;
  constructor(
    @inject(DI_TYPES.BranchLogic) private readonly branchLogic: IBranchLogic,
    @inject(DI_TYPES.KanbanLogic) private readonly kanbanLogic: IKanbanLogic,
    @inject(DI_TYPES.RouterConfigSource)
    private readonly configSource: IRouterConfigSource,
    @inject(DI_TYPES.IssueContextResolver)
    private readonly issueResolver: IIssueContextResolver,
    @inject(DI_TYPES.ClientIssueApi)
    private readonly issueApi: IClientIssueApi,
    @inject(DI_TYPES.ClientPullRequestApi)
    private readonly prApi: IClientPullRequestApi,
    @inject(DI_TYPES.ProcessEnv) env: NodeJS.ProcessEnv,
  ) {
    this.env = env;
  }
  async fetchHierarchy(
    repo: RepositorySlug,
    num: IssueNumber,
  ): Promise<ParentHierarchy> {
    const tracker = TrackerScopeVo.fromRepository(repo),
      h = await this.issueApi.getHierarchy(tracker, num),
      mapDto = (x: ClientIssueDto): IssueContextDto =>
        // Cross-Repo では各 Issue の実所属リポジトリを使い、無ければ引数 repo にフォールバックする
        this.issueResolver.toIssueDto(x.repository ?? repo, {
          number: x.issueNumber.getValue(),
          title: x.title?.getValue(),
          body: x.body?.getValue(),
          state: x.state,
          labels: x.labels,
        });
    return {
      parent: h.parent ? mapDto(h.parent) : null,
      subIssues: h.subIssues.map(mapDto),
      parentSubIssues: h.parentSubIssues.map(mapDto),
    };
  }
  async buildParentAdvanceContext(
    repo: RepositorySlug,
    config: AiLoopConfigDto,
    childNum: IssueNumber,
    defaultBranch?: BranchName,
    ev?: ClientEventPayloadDto | null,
  ): Promise<AdvanceParentProjectContextDto | null> {
    const h = await this.fetchHierarchy(repo, childNum);
    if (!h.parent) return null;
    // 別リポジトリの親は in-repo の advance-parent 起動対象にしない（同番号の別 Issue 誤爆防止）
    if (!h.parent.repository.equals(repo)) return null;
    return this.buildAdvanceContext(
      repo,
      config,
      h.parent,
      h.parentSubIssues,
      defaultBranch,
      ev,
    );
  }
  async resolveCrossRepoParentTarget(
    repo: RepositorySlug,
    childNum: IssueNumber,
  ): Promise<CrossRepoParentTargetDto | null> {
    const h = await this.fetchHierarchy(repo, childNum);
    return resolveCrossRepoParentOrMarker({
      repo,
      childNum,
      parent: h.parent,
      fetchIssue: (r, n) => this.issueResolver.fetchIssue(r, n),
    });
  }
  async buildAdvanceContext(
    repo: RepositorySlug,
    config: AiLoopConfigDto,
    parent: IssueContextDto,
    subIssues: IssueContextDto[],
    defaultBranch?: BranchName,
    ev?: ClientEventPayloadDto | null,
  ): Promise<AdvanceParentProjectContextDto> {
    // 統合ブランチ・PR・イベント取得（branchExists / findOpenByHead / fetchIssueEvents）は常に親リポジトリ（parentRepo）を対象とする。
    const parentRepo = parent.repository,
      sameRepo = parentRepo.equals(repo),
      defBranch =
        defaultBranch ??
        (await this.configSource.resolveDefaultBranch(
          parentRepo,
          sameRepo ? ev : null,
        )),
      intBranch = this.branchLogic.expandPattern(
        config.branches.projectBase.getValue(),
        parent.issueNumber,
      ),
      exists = await this.prApi
        .branchExists(parentRepo, intBranch)
        .catch(() => false);
    const existingPr = exists
      ? await this.prApi
          .findOpenByHead(parentRepo, intBranch, defBranch)
          .catch(() => null)
      : null;
    const parentLabels = parent.labels.map((l) => l.getValue()),
      needHistory =
        this.kanbanLogic.needsEventsForDisambiguation(parentLabels) ||
        Boolean(parent.status && !parent.status.isGroup()),
      parentEvents = needHistory
        ? await this.issueResolver
            .fetchIssueEvents(parentRepo, parent.issueNumber)
            .catch(() => [])
        : [],
      hydratedSubs = await hydrateSyncedSubIssues({
        parentBody: parent.body?.getValue() ?? "",
        existingSubIssues: subIssues,
        fetchIssue: (r, n) => this.issueResolver.fetchIssue(r, n),
      });
    return {
      repository: repo,
      ...(sameRepo ? {} : { parentRepository: parentRepo }),
      config,
      defaultBranch: defBranch,
      hierarchy: {
        parent,
        subIssues: hydratedSubs,
        integrationBranch: exists ? intBranch : null,
      },
      parentEvents,
      existingIntegrationPrNumber: existingPr?.pullRequestNumber ?? null,
    };
  }
  async loadAdvanceParentContext(
    parentRepository?: RepositorySlug,
  ): Promise<AdvanceParentProjectContextDto> {
    const repo = this.configSource.repo(),
      rawParentRepo = this.env.STAGE_PARENT_REPOSITORY?.trim(),
      targetRepo =
        parentRepository ??
        (rawParentRepo ? new RepositorySlug(rawParentRepo) : repo),
      config = this.configSource.loadConfig(),
      ev = targetRepo.equals(repo)
        ? this.configSource.readEventPayload()
        : null,
      n = Number(
        this.env.STAGE_PARENT_ISSUE_NUMBER || this.env.STAGE_ISSUE_NUMBER,
      );
    if (!Number.isSafeInteger(n) || n <= 0)
      throw new Error("STAGE_PARENT_ISSUE_NUMBER が不正です。");
    const parentNum = new IssueNumber(n),
      [parent, h] = await Promise.all([
        this.issueResolver.fetchIssue(targetRepo, parentNum),
        this.fetchHierarchy(targetRepo, parentNum),
      ]);
    return this.buildAdvanceContext(
      repo,
      config,
      parent.dto,
      h.subIssues,
      undefined,
      ev,
    );
  }
}
