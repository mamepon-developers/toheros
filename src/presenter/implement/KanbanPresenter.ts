import { inject, injectable, optional } from "inversify";
import {
  DEFAULT_FALLBACK_LABEL_COLOR,
  LABEL_COLORS,
  LABEL_DESCRIPTIONS,
  LABEL_PREFIX_IMPACT,
  LABEL_PREFIX_SEVERITY,
  LABEL_PREFIX_STATUS,
  LABEL_PREFIX_VERSION,
  PROJECT_ITEM_RESEARCH_ATTEMPTS,
  PROJECT_ITEM_RESEARCH_BACKOFF_MS,
} from "../../../core/entities/constants/index.ts";
import type {
  KanbanLabelSyncRequestDto,
  KanbanSyncRequestDto,
} from "../../../core/entities/dto/index.ts";
import type {
  IssueNumber,
  KanbanStatus,
  PullRequestNumber,
  RepositorySlug,
  RiskImpact,
  RiskSeverity,
  VersionBumpVo,
} from "../../../core/entities/vo/index.ts";
import {
  LabelColorVo,
  LabelName,
  LabelTargetVo,
  TextVo,
  TrackerScopeVo,
} from "../../../core/entities/vo/index.ts";
import type { IClientBoardApi } from "../../client/interfaces/IClientBoardApi.ts";
import type { IClientIssueApi } from "../../client/interfaces/IClientIssueApi.ts";
import type { IClientLabelApi } from "../../client/interfaces/IClientLabelApi.ts";
import type { IClientPullRequestLabelApi } from "../../client/interfaces/IClientPullRequestLabelApi.ts";
import { DI_TYPES } from "../../DITypes.ts";
import type { IKanbanPresenter } from "../interfaces/IKanbanPresenter.ts";

type LabelOptions = {
  readonly target?: "issue" | "pull_request";
  readonly trackerScope?: TrackerScopeVo;
};

const strOf = (l: LabelName | string): string =>
    l instanceof LabelName ? l.getValue() : String(l),
  normKey = (s: string): string => s.toLowerCase().replace(/[\s_-]+/g, "");

@injectable()
export class KanbanPresenter implements IKanbanPresenter {
  constructor(
    @inject(DI_TYPES.ClientLabelApi)
    private readonly labelApi: IClientLabelApi,
    @inject(DI_TYPES.ClientBoardApi)
    private readonly boardApi: IClientBoardApi,
    @inject(DI_TYPES.ClientIssueApi)
    private readonly issueApi: IClientIssueApi,
    @inject(DI_TYPES.ClientPullRequestLabelApi)
    @optional()
    private readonly pullRequestLabelApi?: IClientPullRequestLabelApi,
  ) {}

  /**
   * ラベル操作先を決める。PR 対象はコードリポジトリ側（PR 専用ラベル経路・`RepositorySlug`）、
   * チケット対象は `TrackerScopeVo`（未指定は repository から導出）。
   */
  private labelTarget(
    repository: RepositorySlug,
    options?: LabelOptions,
  ): {
    readonly api: IClientLabelApi | IClientPullRequestLabelApi;
    readonly scope: TrackerScopeVo | RepositorySlug;
  } {
    if (options?.target === "pull_request" && this.pullRequestLabelApi)
      return { api: this.pullRequestLabelApi, scope: repository };
    return {
      api: this.labelApi,
      scope: options?.trackerScope ?? TrackerScopeVo.fromRepository(repository),
    };
  }

  /** 再検索バックオフ用の待機関数（テストでは差し替えて待機を省略できる）。 */
  sleep: (ms: number) => Promise<void> = (ms) =>
    new Promise<void>((resolve) => setTimeout(resolve, ms));

  async ensureLabel(
    repository: RepositorySlug,
    label: LabelName | string,
    options?: LabelOptions,
  ): Promise<void> {
    const { api, scope } = this.labelTarget(repository, options),
      name = strOf(label).trim(),
      color = LABEL_COLORS[name] ?? DEFAULT_FALLBACK_LABEL_COLOR,
      description = LABEL_DESCRIPTIONS[name];
    await (api as IClientLabelApi).ensureLabel(scope, name, {
      color: new LabelColorVo(color),
      ...(description ? { description: new TextVo(description) } : {}),
      ...(options?.target ? { target: new LabelTargetVo(options.target) } : {}),
    });
  }

  async syncVersionLabel(
    repository: RepositorySlug,
    itemNumber: IssueNumber | PullRequestNumber,
    bump: VersionBumpVo,
    options?: LabelOptions,
  ): Promise<void> {
    const { api, scope } = this.labelTarget(repository, options),
      current = (
        await (api as IClientLabelApi).listLabels(scope, itemNumber)
      ).map((l) => l.getValue()),
      target = bump.toLabel();
    await this.applyExclusiveLabel(
      repository,
      itemNumber,
      current,
      LABEL_PREFIX_VERSION,
      target,
      options,
    );
  }

  private async applyExclusiveLabel(
    repo: RepositorySlug,
    issueNumber: IssueNumber | PullRequestNumber,
    current: readonly string[],
    prefix: string,
    target: string,
    options?: LabelOptions,
  ): Promise<void> {
    const { api, scope } = this.labelTarget(repo, options),
      targetLower = target.toLowerCase();
    if (!current.some((l) => l.toLowerCase() === targetLower)) {
      // 既に Issue に付与済みならラベルの存在は確定しているため ensureLabel を省略する。
      await this.ensureLabel(repo, target, options);
      await (api as IClientLabelApi).addLabels(scope, issueNumber, [target]);
    }
    for (const stale of current.filter(
      (l) =>
        l.toLowerCase().startsWith(prefix) && l.toLowerCase() !== targetLower,
    ))
      await (api as IClientLabelApi).removeLabel(scope, issueNumber, stale);
  }

  private async findProjectItemId(
    projectId: TextVo,
    contentId: TextVo,
    attempts: number,
  ): Promise<TextVo | null> {
    for (let attempt = 0; attempt < attempts; attempt++) {
      if (attempt > 0)
        await this.sleep(PROJECT_ITEM_RESEARCH_BACKOFF_MS * attempt);
      const found = await this.boardApi.findItemId(projectId, contentId);
      if (found) return found;
    }
    return null;
  }

  private async ensureItemId(
    projectId: TextVo,
    contentId: TextVo,
  ): Promise<TextVo> {
    const existing = await this.findProjectItemId(
      projectId,
      contentId,
      1,
    ).catch(() => null);
    if (existing) return existing;
    const added = await this.boardApi.addItem(projectId, contentId);
    if (added.added.getValue() && added.itemId) return added.itemId;
    const found = await this.findProjectItemId(
      projectId,
      contentId,
      PROJECT_ITEM_RESEARCH_ATTEMPTS,
    );
    if (found) return found;
    throw new Error(
      added.conflictReason?.getValue() ||
        `Board item conflict for project=${projectId.getValue()}, content=${contentId.getValue()}`,
    );
  }

  private async applyIssueLabels(
    repository: RepositorySlug,
    trackerScope: TrackerScopeVo,
    issueNumber: IssueNumber,
    current: readonly string[],
    status?: KanbanStatus | null,
    impact?: RiskImpact | null,
    severity?: RiskSeverity | null,
  ): Promise<void> {
    if (status)
      await this.applyExclusiveLabel(
        repository,
        issueNumber,
        current,
        LABEL_PREFIX_STATUS,
        `${LABEL_PREFIX_STATUS}${status.getValue()}`,
        { trackerScope },
      );
    if (impact)
      await this.applyExclusiveLabel(
        repository,
        issueNumber,
        current,
        LABEL_PREFIX_IMPACT,
        `${LABEL_PREFIX_IMPACT}${impact.getValue().toLowerCase()}`,
        { trackerScope },
      );
    if (severity)
      await this.applyExclusiveLabel(
        repository,
        issueNumber,
        current,
        LABEL_PREFIX_SEVERITY,
        `${LABEL_PREFIX_SEVERITY}${severity.getValue().toLowerCase()}`,
        { trackerScope },
      );
  }

  private async syncBoardFields({
    repository,
    scope,
    nodeId,
    board,
    projectNumberOverride,
    status,
    impact,
    severity,
  }: {
    readonly repository: RepositorySlug;
    readonly scope: TrackerScopeVo;
    readonly nodeId: TextVo;
    readonly board: KanbanSyncRequestDto["board"];
    readonly projectNumberOverride?: KanbanSyncRequestDto["projectNumberOverride"];
    readonly status?: KanbanStatus | null;
    readonly impact?: RiskImpact | null;
    readonly severity?: RiskSeverity | null;
  }): Promise<string | null> {
    const project = await this.boardApi.resolveBoard({
      repository,
      scope,
      owner: board.owner,
      projectNumber:
        projectNumberOverride !== undefined
          ? projectNumberOverride
          : board.projectNumber,
    });
    if (!project) return null;
    const itemId = await this.ensureItemId(project.id, nodeId);
    for (const [fieldName, optVal] of [
      [
        board.fields.status.getValue(),
        status ? board.statuses.get(status.getValue()).getValue() : "",
      ],
      [board.fields.impact.getValue(), impact ? impact.getValue() : ""],
      [board.fields.severity.getValue(), severity ? severity.getValue() : ""],
    ] as const) {
      const field = optVal
          ? project.fields.find(
              (f) => normKey(f.name.getValue()) === normKey(fieldName),
            )
          : undefined,
        option = field?.options.find(
          (o) => normKey(o.name.getValue()) === normKey(optVal),
        );
      if (field && option)
        await this.boardApi.updateSingleSelectField({
          boardId: project.id,
          itemId,
          fieldId: field.id,
          optionId: option.id,
        });
    }
    return itemId.getValue();
  }

  async syncIssueLabels({
    repository,
    trackerScope,
    issueNumber,
    board,
    status,
    impact,
    severity,
  }: KanbanLabelSyncRequestDto): Promise<void> {
    if (!status && !impact && !severity) return;
    const scope = trackerScope ?? TrackerScopeVo.fromRepository(repository),
      issue = await this.issueApi.getIssue(scope, issueNumber);
    await this.applyIssueLabels(
      repository,
      scope,
      issueNumber,
      issue.labels.map((l) => l.getValue()),
      status,
      impact,
      severity,
    );
    if (board && typeof this.boardApi?.resolveBoard === "function") {
      await this.syncBoardFields({
        repository,
        scope,
        nodeId: issue.nodeId,
        board,
        status,
        impact,
        severity,
      }).catch(() => null);
    }
  }

  async syncIssueKanban({
    repository,
    trackerScope,
    issueNumber,
    board,
    projectNumberOverride,
    status,
    impact,
    severity,
  }: KanbanSyncRequestDto): Promise<{ readonly projectItemId: string | null }> {
    const scope = trackerScope ?? TrackerScopeVo.fromRepository(repository),
      issue = await this.issueApi.getIssue(scope, issueNumber);
    await this.applyIssueLabels(
      repository,
      scope,
      issueNumber,
      issue.labels.map((l) => l.getValue()),
      status,
      impact,
      severity,
    );
    const projectItemId = await this.syncBoardFields({
      repository,
      scope,
      nodeId: issue.nodeId,
      board,
      projectNumberOverride,
      status,
      impact,
      severity,
    });
    return { projectItemId };
  }
}
