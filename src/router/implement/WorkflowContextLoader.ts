import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { inject, injectable, optional } from "inversify";
import {
  AI_BACKLOG_ISSUES_QUERY_LIMIT,
  CONFIG_PATH_CANDIDATES,
  LABEL_AUTO_RELEASE_ELIGIBLE,
  LABEL_PREFIX_IMPACT,
  LABEL_PREFIX_SEVERITY,
  LABEL_PREFIX_STATUS,
  LABEL_PREFIX_VERSION,
  LABEL_STATUS_BACKLOG,
  LABEL_STATUS_RELEASE,
  LOCKFILES,
  RECENT_ISSUES_DISCOVERY_LIMIT,
  RELEASE_ISSUES_QUERY_LIMIT,
  TRUSTED_COLLABORATOR_PERMISSIONS,
  UNTRUSTED_ISSUE_PLACEHOLDER,
} from "../../../core/entities/constants/index.ts";
import {
  type AdvanceParentProjectContextDto,
  type AiLoopConfigDto,
  type ClientEventPayloadDto,
  type ClientIssueCommentDto,
  type ClientIssueDto,
  type ClientIssueEventDto,
  type ClientItemStateDto,
  type ClientPullRequestDto,
  type ClientPullRequestReviewDto,
  type ClientReviewCommentDto,
  type DecomposeProjectLatestStateDto,
  type EvaluateGateContextDto,
  filterRevisionReplies,
  type ImplementApplyStageInputDto,
  type ImplementPrepareDto,
  type ImplementReviewResumeDto,
  type ImplementStageContextDto,
  type ImplementThinkStageInputDto,
  type IssueContextDto,
  type PatchArtifactDto,
  type PatchModeChangeDto,
  type PromoteReleaseApplyStageInputDto,
  type PromoteReleaseLatestStateDto,
  type PromoteReleasePrepareDto,
  type PromoteReleaseStageContextDto,
  type PromoteReleaseThinkStageInputDto,
  type PullRequestContextDto,
  parseRevisionSummary,
  parseThinkResult,
  type ReleaseTargetInputDto,
  type ResolveCacheContextDto,
  type RevisePrApplyStageInputDto,
  type RevisePrContextDto,
  type RevisePrLatestStateDto,
  type RevisePrPrepareDto,
  type RevisePrThinkStageInputDto,
  type RevisionSummaryDto,
  type ThinkResultDto,
  type WorkflowAcceptanceDto,
  type WriteSpecLatestStateDto,
} from "../../../core/entities/dto/index.ts";
import {
  type IShellExecutor,
  resolveImplementArtifactPaths,
  resolvePromoteReleaseArtifactPaths,
  resolveRevisePrArtifactPaths,
  shellQuote,
} from "../../../core/entities/utility/index.ts";
import {
  AuthorAssociationVo,
  BodyVo,
  BranchName,
  ClientActorVo,
  CollaboratorPermissionVo,
  CommitSha,
  CountVo,
  EventActionVo,
  FlagVo,
  GitAuthorVo,
  ImplementPrepareOutcomeVo,
  IssueNumber,
  IssueStateFilterVo,
  ItemStateVo,
  KanbanStatus,
  LabelName,
  PromoteReleasePrepareOutcomeVo,
  PullRequestMergeableStateVo,
  PullRequestNumber,
  PullRequestReviewStateVo,
  RepositorySlug,
  RevisePrPrepareOutcomeVo,
  stringifyWithVo,
  TextVo,
  type TransitionEventVo,
} from "../../../core/entities/vo/index.ts";
import type { IClientIssueApi } from "../../client/interfaces/IClientIssueApi.ts";
import type { IClientPullRequestApi } from "../../client/interfaces/IClientPullRequestApi.ts";
import type { IClientRunContext } from "../../client/interfaces/IClientRunContext.ts";
import { DI_TYPES } from "../../DITypes.ts";
import type { AutoMergeGate3ContextDto } from "../../handler/interfaces/IAutoMergeGate3Handler.ts";
import type { DecomposeProjectContextDto } from "../../handler/interfaces/IDecomposeProjectHandler.ts";
import type { DeployAndDiscoverContextDto } from "../../handler/interfaces/IDeployAndDiscoverHandler.ts";
import type { EvaluateGateReloadableContext } from "../../handler/interfaces/IEvaluateGateHandler.ts";
import type {
  ImplementContextDto,
  ImplementReloadableContext,
} from "../../handler/interfaces/IImplementHandler.ts";
import type {
  PromoteReleaseContextDto,
  PromoteReleaseReloadableContext,
} from "../../handler/interfaces/IPromoteReleaseHandler.ts";
import type { RevisePrReloadableContext } from "../../handler/interfaces/IRevisePrHandler.ts";
import type { SyncKanbanContextDto } from "../../handler/interfaces/ISyncKanbanHandler.ts";
import type { WriteSpecContextDto } from "../../handler/interfaces/IWriteSpecHandler.ts";
import type { IBranchLogic } from "../../logic/interfaces/IBranchLogic.ts";
import type { ICacheLogic } from "../../logic/interfaces/ICacheLogic.ts";
import type { IConfigLogic } from "../../logic/interfaces/IConfigLogic.ts";
import type { IKanbanLogic } from "../../logic/interfaces/IKanbanLogic.ts";
import type { IPrMergeLogic } from "../../logic/interfaces/IPrMergeLogic.ts";
import type { IRiskLogic } from "../../logic/interfaces/IRiskLogic.ts";
import type { IStateTransitionLogic } from "../../logic/interfaces/IStateTransitionLogic.ts";
import type { IWorkflowContextLoader } from "../interfaces/IWorkflowContextLoader.ts";

const TRACKED_PREFIXES = [
  LABEL_PREFIX_STATUS,
  LABEL_PREFIX_IMPACT,
  LABEL_PREFIX_SEVERITY,
  LABEL_PREFIX_VERSION,
] as const;
const toState = (s?: string | ItemStateVo): ClientItemStateDto =>
  ItemStateVo.from(s);
const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);
const toCount = (v: unknown): CountVo => {
  const n = Number(v ?? 0);
  return new CountVo(Number.isFinite(n) && n > 0 ? Math.trunc(n) : 0);
};
const toOptCount = (v: unknown): CountVo | null =>
  typeof v === "number" && Number.isSafeInteger(v) && v >= 0
    ? new CountVo(v)
    : null;
const toOptText = (v: unknown): TextVo | null =>
  typeof v === "string" ? new TextVo(v) : null;
const toOptActor = (v: unknown): ClientActorVo | null =>
  isObj(v)
    ? ClientActorVo.fromPlain({
        login: typeof v.login === "string" ? v.login : null,
        type: typeof v.type === "string" ? v.type : null,
      })
    : null;
const rehydrateComment = (raw: unknown): ClientIssueCommentDto => {
  const o = isObj(raw) ? raw : {};
  return {
    ...(o.body !== undefined
      ? { body: o.body === null ? null : new BodyVo(String(o.body)) }
      : {}),
    ...(typeof o.createdAt === "string"
      ? { createdAt: new TextVo(o.createdAt) }
      : {}),
    ...(o.authorAssociation !== undefined
      ? {
          authorAssociation: AuthorAssociationVo.fromNullable(
            o.authorAssociation,
          ),
        }
      : {}),
    ...(o.user !== undefined ? { user: toOptActor(o.user) } : {}),
  };
};
const toOptCommitSha = (v: unknown): CommitSha | null => {
  if (typeof v !== "string") return null;
  const sha = CommitSha.of(v);
  return sha.isValid() ? sha : null;
};
const rehydrateReview = (raw: unknown): ClientPullRequestReviewDto => {
  const o = isObj(raw) ? raw : {};
  return {
    id: toCount(o.id),
    state: PullRequestReviewStateVo.fromNullable(o.state),
    body: typeof o.body === "string" ? new BodyVo(o.body) : null,
    submittedAt: toOptText(o.submittedAt),
    htmlUrl: toOptText(o.htmlUrl),
    authorAssociation: AuthorAssociationVo.fromNullable(o.authorAssociation),
    user: toOptActor(o.user),
    commitId: toOptCommitSha(o.commitId),
  };
};
const rehydrateReviewComment = (raw: unknown): ClientReviewCommentDto => {
  const o = isObj(raw) ? raw : {};
  return {
    id: toCount(o.id),
    pullRequestReviewId: toOptCount(o.pullRequestReviewId),
    inReplyToId: toOptCount(o.inReplyToId),
    path: new TextVo(typeof o.path === "string" ? o.path : ""),
    line: toOptCount(o.line),
    originalLine: toOptCount(o.originalLine),
    diffHunk: toOptText(o.diffHunk),
    body: new BodyVo(typeof o.body === "string" ? o.body : ""),
    authorAssociation: AuthorAssociationVo.fromNullable(o.authorAssociation),
    user: toOptActor(o.user),
  };
};
const needsEventsForDisambiguation = (
  labels: readonly string[],
  triggerLabel = "",
): boolean => {
  const trig = triggerLabel.trim().toLowerCase(),
    lowers = labels.map((l) => l.toLowerCase());
  return TRACKED_PREFIXES.some(
    (p) =>
      lowers.filter((l) => l.startsWith(p)).length > 1 &&
      !(trig.startsWith(p) && lowers.includes(trig)),
  );
};

@injectable()
export class WorkflowContextLoader implements IWorkflowContextLoader {
  private readonly env: NodeJS.ProcessEnv;
  /** `(repository, login)` 単位の権限照会メモ。インスタンス（= ステージ実行）ごとに保持し、永続共有しない。 */
  private readonly permissionCache = new Map<
    string,
    Promise<CollaboratorPermissionVo>
  >();
  constructor(
    @inject(DI_TYPES.ConfigLogic) private readonly configLogic: IConfigLogic,
    @inject(DI_TYPES.BranchLogic) private readonly branchLogic: IBranchLogic,
    @inject(DI_TYPES.CacheLogic) private readonly cacheLogic: ICacheLogic,
    @inject(DI_TYPES.KanbanLogic) private readonly kanbanLogic: IKanbanLogic,
    @inject(DI_TYPES.RiskLogic) private readonly riskLogic: IRiskLogic,
    @inject(DI_TYPES.PrMergeLogic) private readonly prMergeLogic: IPrMergeLogic,
    @inject(DI_TYPES.StateTransitionLogic)
    private readonly stateTransitionLogic: IStateTransitionLogic,
    @inject(DI_TYPES.ShellExecutor) private readonly shell: IShellExecutor,
    @inject(DI_TYPES.ClientRunContext)
    private readonly runContext: IClientRunContext,
    @inject(DI_TYPES.ClientIssueApi)
    private readonly issueApi: IClientIssueApi,
    @inject(DI_TYPES.ClientPullRequestApi)
    private readonly prApi: IClientPullRequestApi,
    @inject(DI_TYPES.ProcessEnv) @optional() env?: NodeJS.ProcessEnv,
  ) {
    this.env = env ?? {};
  }
  /** Permission API で write 以上か判定する（同一 login は 1 回のみ照会。失敗は none でフェイルクローズ）。 */
  private lookupPermission(
    repo: RepositorySlug,
    login: string,
    api: Pick<IClientIssueApi, "getCollaboratorPermission"> = this.issueApi,
  ): Promise<CollaboratorPermissionVo> {
    const key = `${repo.getValue().toLowerCase()}\u0000${login.toLowerCase()}`;
    let p = this.permissionCache.get(key);
    if (!p) {
      p = api
        .getCollaboratorPermission(repo, login)
        .catch(() => CollaboratorPermissionVo.None);
      this.permissionCache.set(key, p);
    }
    return p;
  }
  /** 認可 Bot、または Permission が write+（admin / maintain / write）のユーザーのみ信頼する。 */
  private async isTrustedActor(
    repo: RepositorySlug,
    user: ClientActorVo | null | undefined,
    api?: Pick<IClientIssueApi, "getCollaboratorPermission">,
  ): Promise<boolean> {
    if (this.kanbanLogic.isBotLogin(user?.login, user?.type)) return true;
    const login = (user?.login?.getValue() ?? "").trim();
    if (!login) return false;
    return (await this.lookupPermission(repo, login, api)).isTrusted(
      TRUSTED_COLLABORATOR_PERMISSIONS,
    );
  }
  private async filterTrusted<
    T extends { readonly user?: ClientActorVo | null },
  >(
    repo: RepositorySlug,
    items: readonly T[],
    api?: Pick<IClientIssueApi, "getCollaboratorPermission">,
  ): Promise<T[]> {
    const flags = await Promise.all(
      items.map((it) => this.isTrustedActor(repo, it.user, api)),
    );
    return items.filter((_, i) => flags[i]);
  }
  private loadConfig(): AiLoopConfigDto {
    const explicit = this.env.STAGE_CONFIG_PATH;
    const p = explicit
      ? explicit
      : (CONFIG_PATH_CANDIDATES.find((c) => existsSync(c)) ??
        CONFIG_PATH_CANDIDATES[0]);
    return existsSync(p)
      ? this.configLogic.normalizeConfig(
          this.configLogic.parseConfigJson(readFileSync(p, "utf8"), p),
        )
      : this.configLogic.normalizeConfig({});
  }
  /**
   * PR を対象とするステージ（review-gate / revise-pr / approve-release）用に、
   * PR の head ではなく **ベースブランチ** 上の設定ファイルを読み込む。
   * PR 自身が `.github/toheros.json` を書き換えてガードレール（protectedGlobs・riskMatrix 等）や
   * 品質ゲートのコマンドを改変できないようにするため。新パスが取得できない場合のみ旧パスを試し、
   * どれも取得できない場合は既定値（安全側）を使う。
   */
  private loadConfigFromBaseRef(baseRef: string): AiLoopConfigDto {
    const candidates = (
      this.env.STAGE_CONFIG_PATH
        ? [this.env.STAGE_CONFIG_PATH]
        : CONFIG_PATH_CANDIDATES
    ).map((c) => c.replace(/^\.\//, ""));
    let lastErr: unknown;
    for (const p of candidates) {
      try {
        const raw = this.shell.capture(
          `git fetch --no-tags --quiet origin ${shellQuote(baseRef)} && git show ${shellQuote(`FETCH_HEAD:${p}`)}`,
        );
        return this.configLogic.normalizeConfig(
          this.configLogic.parseConfigJson(raw, `${baseRef}:${p}`),
        );
      } catch (err) {
        lastErr = err;
      }
    }
    console.warn(
      `[config] Could not load ${candidates.join(" / ")} from base branch "${baseRef}" (${lastErr instanceof Error ? lastErr.message : String(lastErr)}); falling back to default configuration.`,
    );
    return this.configLogic.normalizeConfig({});
  }
  /** PR のベースブランチ名を解決する（イベントペイロード優先、無ければ API で取得）。 */
  private async resolvePrBaseRef(
    repo: RepositorySlug,
    ev: ClientEventPayloadDto | null,
  ): Promise<string> {
    const prNum = Number(
      this.env.STAGE_PR_NUMBER || ev?.pullRequest?.pullRequestNumber.getValue(),
    );
    if (
      ev?.pullRequest &&
      ev.pullRequest.pullRequestNumber.getValue() === prNum &&
      ev.pullRequest.baseBranch
    )
      return ev.pullRequest.baseBranch.getValue();
    return (
      await this.prApi.get(repo, new PullRequestNumber(prNum))
    ).baseBranch.getValue();
  }
  private async loadPrStageConfig(
    repo: RepositorySlug,
    ev: ClientEventPayloadDto | null,
  ): Promise<AiLoopConfigDto> {
    return this.loadConfigFromBaseRef(await this.resolvePrBaseRef(repo, ev));
  }
  private readEventPayload(): ClientEventPayloadDto | null {
    return this.runContext.readEventPayload();
  }
  private repo(): RepositorySlug {
    return this.runContext.repository();
  }
  private runUrl(repo: RepositorySlug): string {
    return this.runContext.runUrl(repo).getValue();
  }
  private commitAuthor(): GitAuthorVo {
    const slug = (this.env.GH_APP_SLUG ?? "").trim();
    return slug
      ? GitAuthorVo.of(`${slug}[bot]`, `${slug}[bot]@users.noreply.github.com`)
      : GitAuthorVo.DEFAULT_BOT;
  }
  private toIssueDto(
    repo: RepositorySlug,
    raw: {
      number: number;
      title?: string;
      body?: string | null;
      state?: string | ItemStateVo;
      labels: readonly (LabelName | string)[];
      /** true の場合（作成者が未信頼）、title / body をプレースホルダーへ置換する。 */
      untrusted?: boolean;
    },
    events?: readonly ClientIssueEventDto[],
    triggerLabel = "",
  ): IssueContextDto {
    const labels = raw.labels.map((n) =>
        n instanceof LabelName ? n : new LabelName(n),
      ),
      risk = this.riskLogic.extractRiskFromLabels(labels);
    const untrusted = raw.untrusted === true;
    return {
      repository: repo,
      issueNumber: new IssueNumber(raw.number),
      state: toState(raw.state),
      title: new TextVo(
        untrusted ? UNTRUSTED_ISSUE_PLACEHOLDER : (raw.title ?? ""),
      ),
      body: new BodyVo(
        untrusted ? UNTRUSTED_ISSUE_PLACEHOLDER : (raw.body ?? ""),
      ),
      labels,
      status: this.kanbanLogic.resolveLatestStatus(
        labels,
        events,
        triggerLabel,
      ),
      impact: risk.impact,
      severity: risk.severity,
    };
  }
  private async resolveDefaultBranch(
    repo: RepositorySlug,
    ev?: ClientEventPayloadDto | null,
  ): Promise<BranchName> {
    return this.runContext.resolveDefaultBranch(repo, ev);
  }
  private async fetchBranchExists(
    repo: RepositorySlug,
    branch: BranchName,
  ): Promise<boolean> {
    return this.prApi.branchExists(repo, branch).catch(() => false);
  }
  private async fetchIssue(
    repo: RepositorySlug,
    num: IssueNumber,
    events?: readonly ClientIssueEventDto[],
    triggerLabel = "",
    screenAuthor = false,
  ): Promise<{ dto: IssueContextDto; raw: ClientIssueDto }> {
    const raw = await this.issueApi.getIssue(repo, num);
    return {
      raw,
      dto: this.toIssueDto(
        repo,
        {
          number: raw.issueNumber.getValue(),
          title: raw.title?.getValue(),
          body: raw.body?.getValue(),
          state: raw.state,
          labels: raw.labels,
          untrusted: screenAuthor
            ? !(await this.isTrustedActor(repo, raw.user))
            : undefined,
        },
        events,
        triggerLabel,
      ),
    };
  }
  private async resolveTriggerIssue(
    repo: RepositorySlug,
    num: IssueNumber,
    ev: ClientEventPayloadDto | null,
    triggerLabel = "",
  ): Promise<{
    dto: IssueContextDto;
    raw: ClientIssueDto;
    events: ClientIssueEventDto[];
    fromEvent: boolean;
  }> {
    const evIssue = ev?.issue;
    if (evIssue?.issueNumber.equals(num)) {
      const names = evIssue.labels.map((l) => l.getValue()),
        events = needsEventsForDisambiguation(names, triggerLabel)
          ? await this.fetchIssueEvents(repo, num)
          : [],
        raw: ClientIssueDto = {
          issueNumber: num,
          nodeId: evIssue.nodeId ?? new TextVo(""),
          state: evIssue.state ?? ItemStateVo.Open,
          title: evIssue.title ?? new TextVo(""),
          body: evIssue.body ?? new BodyVo(""),
          labels: evIssue.labels,
          isPullRequest: evIssue.isPullRequest,
          ...(evIssue.hasParent !== null
            ? { hasParent: evIssue.hasParent }
            : {}),
          ...(evIssue.subIssueCount !== null
            ? { subIssueCount: evIssue.subIssueCount }
            : {}),
          authorAssociation: evIssue.authorAssociation,
          user: evIssue.user,
        };
      return {
        raw,
        events,
        fromEvent: true,
        dto: this.toIssueDto(
          repo,
          {
            number: num.getValue(),
            title: evIssue.title?.getValue(),
            body: evIssue.body?.getValue(),
            state: evIssue.state ?? undefined,
            labels: evIssue.labels,
            untrusted: !(await this.isTrustedActor(repo, raw.user)),
          },
          events,
          triggerLabel,
        ),
      };
    }
    const events = await this.fetchIssueEvents(repo, num),
      { dto, raw } = await this.fetchIssue(
        repo,
        num,
        events,
        triggerLabel,
        true,
      );
    return { dto, raw, events, fromEvent: false };
  }
  private fetchIssueEvents(
    repo: RepositorySlug,
    num: IssueNumber,
  ): Promise<ClientIssueEventDto[]> {
    return this.issueApi.listEvents(repo, num);
  }
  private fetchIssueComments(
    repo: RepositorySlug,
    num: IssueNumber,
  ): Promise<ClientIssueCommentDto[]> {
    // 外部ユーザーのコメントは AI プロンプトへ渡さない（プロンプトインジェクション対策）。
    return this.issueApi
      .listComments(repo, num)
      .then((cs) => this.filterTrusted(repo, cs));
  }
  /** 認可 Bot または write+ 権限ユーザーのレビューのみを返す。 */
  private async listTrustedReviews(
    repo: RepositorySlug,
    prNum: PullRequestNumber,
  ): Promise<ClientPullRequestReviewDto[]> {
    return this.filterTrusted(
      repo,
      await this.prApi.listReviews(repo, prNum),
      this.prApi,
    );
  }
  /** 認可 Bot または write+ 権限ユーザーのインラインコメントのみを返す。 */
  private async listTrustedReviewComments(
    repo: RepositorySlug,
    prNum: PullRequestNumber,
  ): Promise<ClientReviewCommentDto[]> {
    return this.filterTrusted(
      repo,
      await this.prApi.listReviewComments(repo, prNum),
      this.prApi,
    );
  }
  /**
   * `WorkflowRouter`（保護パス・同期呼び出し）互換のため同期シグネチャを維持する。
   * レビュー投稿者の信頼判定は Permission API（非同期）が必要なため、判定本体は
   * {@link assertTrustedReviewTrigger}（`loadRevisePrContext` / `loadPromoteReleaseContext` 内）で行う。
   */
  rejectUntrustedReviewTrigger(): string | null {
    return null;
  }
  /**
   * `pull_request_review` イベントで起動された場合、レビュー投稿者が認可 Bot / write+ でなければ
   * 例外で処理を中断する（フェイルクローズ）。レビュー以外のイベントでは何もしない。
   */
  private async assertTrustedReviewTrigger(
    repo: RepositorySlug,
  ): Promise<void> {
    const ev = this.readEventPayload(),
      review = ev?.review;
    if (review) {
      if (await this.isTrustedActor(repo, review.user, this.prApi)) return;
      const login = review.user?.login?.getValue() ?? "unknown";
      throw new Error(
        `Ignored review by untrusted author "${login}" (permission is below write).`,
      );
    }
    if (ev?.action?.equals(EventActionVo.Closed) && ev.sender) {
      if (await this.isTrustedActor(repo, ev.sender, this.prApi)) return;
      const login = ev.sender.login?.getValue() ?? "unknown";
      throw new Error(
        `Ignored review by untrusted author "${login}" (permission is below write).`,
      );
    }
  }
  private async fetchHierarchy(
    repo: RepositorySlug,
    num: IssueNumber,
  ): Promise<{
    parent: IssueContextDto | null;
    subIssues: IssueContextDto[];
    parentSubIssues: IssueContextDto[];
  }> {
    const h = await this.issueApi.getHierarchy(repo, num),
      mapDto = (x: ClientIssueDto): IssueContextDto =>
        this.toIssueDto(repo, {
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
  private async buildParentAdvanceContext(
    repo: RepositorySlug,
    config: AiLoopConfigDto,
    childNum: IssueNumber,
    defaultBranch?: BranchName,
    ev?: ClientEventPayloadDto | null,
  ): Promise<AdvanceParentProjectContextDto | null> {
    const h = await this.fetchHierarchy(repo, childNum);
    if (!h.parent) return null;
    return this.buildAdvanceContext(
      repo,
      config,
      h.parent,
      h.parentSubIssues,
      defaultBranch,
      ev,
    );
  }
  private async buildAdvanceContext(
    repo: RepositorySlug,
    config: AiLoopConfigDto,
    parent: IssueContextDto,
    subIssues: IssueContextDto[],
    defaultBranch?: BranchName,
    ev?: ClientEventPayloadDto | null,
  ): Promise<AdvanceParentProjectContextDto> {
    const defBranch =
        defaultBranch ?? (await this.resolveDefaultBranch(repo, ev)),
      intBranch = this.branchLogic.expandPattern(
        config.branches.projectBase.getValue(),
        parent.issueNumber,
      ),
      exists = await this.fetchBranchExists(repo, intBranch);
    const existingPr = exists
      ? await this.prApi
          .findOpenByHead(repo, intBranch, defBranch)
          .catch(() => null)
      : null;
    const parentLabels = parent.labels.map((l) => l.getValue()),
      parentEvents = needsEventsForDisambiguation(parentLabels)
        ? await this.fetchIssueEvents(repo, parent.issueNumber).catch(() => [])
        : [];
    return {
      repository: repo,
      config,
      defaultBranch: defBranch,
      hierarchy: {
        parent,
        subIssues,
        integrationBranch: exists ? intBranch : null,
      },
      parentEvents,
      existingIntegrationPrNumber: existingPr?.pullRequestNumber ?? null,
    };
  }
  /** `STAGE_PARENT_ISSUE_NUMBER` の親 Issue から統合進行コンテキストを組み立てる（Read-Only）。 */
  async loadAdvanceParentContext(): Promise<AdvanceParentProjectContextDto> {
    const repo = this.repo(),
      config = this.loadConfig(),
      ev = this.readEventPayload(),
      n = Number(
        this.env.STAGE_PARENT_ISSUE_NUMBER || this.env.STAGE_ISSUE_NUMBER,
      );
    if (!Number.isSafeInteger(n) || n <= 0)
      throw new Error("STAGE_PARENT_ISSUE_NUMBER が不正です。");
    const parentNum = new IssueNumber(n),
      [parent, h] = await Promise.all([
        this.fetchIssue(repo, parentNum),
        this.fetchHierarchy(repo, parentNum),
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
  async loadResolveCacheContext(): Promise<ResolveCacheContextDto> {
    let packageManager: string | undefined;
    try {
      packageManager = this.loadConfig().packageManager.getValue();
    } catch {
      packageManager = undefined;
    }
    const existingLockfiles = LOCKFILES.filter((f) => existsSync(f)),
      dec = this.cacheLogic.resolvePackageManagerCache(
        existingLockfiles.map((f) => new TextVo(f)),
        packageManager ? new TextVo(packageManager) : null,
      );
    const cacheDependencyPath = dec.cacheDependencyPath.getValue();
    const lockfileHash =
      cacheDependencyPath && existsSync(cacheDependencyPath)
        ? createHash("sha256")
            .update(readFileSync(cacheDependencyPath))
            .digest("hex")
        : undefined;
    let npmCacheDir: string | undefined;
    if (dec.cache.getValue() === "npm") {
      try {
        npmCacheDir = this.shell.capture("npm config get cache");
      } catch {
        npmCacheDir = undefined;
      }
    }
    return {
      homeDir: new TextVo(homedir()),
      platform: new TextVo(process.platform),
      arch: new TextVo(process.arch),
      nodeMajor: new TextVo(process.versions.node.split(".")[0] || "24"),
      existingLockfiles: existingLockfiles.map((f) => new TextVo(f)),
      packageManager: packageManager ? new TextVo(packageManager) : null,
      lockfileHash: lockfileHash ? new TextVo(lockfileHash) : null,
      npmCacheDir: npmCacheDir ? new TextVo(npmCacheDir) : null,
      pnpmHome: this.env.PNPM_HOME ? new TextVo(this.env.PNPM_HOME) : null,
      date: null,
      outputFilePath: this.runContext.outputFilePath() ?? undefined,
    };
  }
  async loadSyncKanbanContext(): Promise<SyncKanbanContextDto> {
    const repo = this.repo(),
      config = this.loadConfig(),
      ev = this.readEventPayload(),
      num = new IssueNumber(
        Number(
          this.env.STAGE_ISSUE_NUMBER || ev?.issue?.issueNumber.getValue(),
        ),
      ),
      eventAction =
        this.env.STAGE_EVENT_ACTION || ev?.action?.getValue() || "labeled",
      triggerLabel =
        this.env.STAGE_TRIGGER_LABEL || ev?.label?.getValue() || "";
    const { dto, raw, events } = await this.resolveTriggerIssue(
      repo,
      num,
      ev,
      triggerLabel,
    );
    // Only an explicit `false` (`parent_issue_url: null`) means "no parent"; `undefined` must still be explored.
    const mayHaveParent = raw.hasParent?.getValue() !== false;
    return {
      issue: dto,
      config,
      eventAction,
      triggerLabel,
      issueEvents: events,
      hasParent: Boolean(raw.hasParent?.getValue()),
      subIssueCount: raw.subIssueCount?.getValue() ?? 0,
      // Resolved lazily after the Kanban sync so the hierarchy reflects the updated labels.
      loadLatestIssue: async () => (await this.fetchIssue(repo, num)).dto,
      loadParentAdvanceContext: mayHaveParent
        ? () => this.buildParentAdvanceContext(repo, config, num, undefined, ev)
        : undefined,
    };
  }
  async loadDecomposeProjectContext(): Promise<DecomposeProjectContextDto> {
    const repo = this.repo(),
      config = this.loadConfig(),
      ev = this.readEventPayload(),
      num = new IssueNumber(
        Number(
          this.env.STAGE_ISSUE_NUMBER || ev?.issue?.issueNumber.getValue(),
        ),
      ),
      triggerLabel =
        this.env.STAGE_TRIGGER_LABEL || ev?.label?.getValue() || "";
    const [{ dto, raw, events }, comments, defaultBranch, h] =
      await Promise.all([
        this.resolveTriggerIssue(repo, num, ev, triggerLabel),
        this.fetchIssueComments(repo, num),
        this.resolveDefaultBranch(repo, ev),
        this.fetchHierarchy(repo, num),
      ]);
    const wasUntrusted = dto.title.getValue() === UNTRUSTED_ISSUE_PLACEHOLDER;
    const reloadLatestState =
      async (): Promise<DecomposeProjectLatestStateDto> => {
        const [freshIssue, latestH] = await Promise.all([
          this.issueApi.getIssue(repo, num),
          this.fetchHierarchy(repo, num),
        ]);
        const names = freshIssue.labels.map((l) => l.getValue()),
          freshEvents = needsEventsForDisambiguation(names)
            ? await this.fetchIssueEvents(repo, num)
            : [];
        const screenAuthor =
          wasUntrusted ||
          freshIssue.authorAssociation !== undefined ||
          freshIssue.user !== undefined;
        const latestIssue = this.toIssueDto(
          repo,
          {
            number: freshIssue.issueNumber.getValue(),
            title: wasUntrusted
              ? UNTRUSTED_ISSUE_PLACEHOLDER
              : freshIssue.title?.getValue(),
            body: wasUntrusted
              ? UNTRUSTED_ISSUE_PLACEHOLDER
              : freshIssue.body?.getValue(),
            state: freshIssue.state,
            labels: freshIssue.labels,
            untrusted: screenAuthor
              ? !(await this.isTrustedActor(repo, freshIssue.user))
              : undefined,
          },
          freshEvents,
          triggerLabel,
        );
        const rawNodeId =
          freshIssue.nodeId.getValue() || raw.nodeId.getValue() || undefined;
        return {
          issue: latestIssue,
          issueNodeId: rawNodeId ? new TextVo(rawNodeId) : undefined,
          issueEvents: freshEvents,
          hasParent: new FlagVo(
            Boolean(latestH.parent) ||
              Boolean(freshIssue.hasParent?.getValue()),
          ),
          existingSubIssueCount: new CountVo(
            Math.max(
              latestH.subIssues.length,
              freshIssue.subIssueCount?.getValue() ?? 0,
            ),
          ),
        };
      };
    return {
      issue: dto,
      issueNodeId: raw.nodeId.getValue() || undefined,
      config,
      defaultBranch,
      triggerLabel,
      issueEvents: events,
      issueComments: comments,
      hasParent: Boolean(h.parent) || Boolean(raw.hasParent?.getValue()),
      existingSubIssueCount: h.subIssues.length,
      runUrl: this.runUrl(repo),
      reloadParentBody: async () =>
        (await this.fetchIssue(repo, num)).dto.body.getValue(),
      reloadLatestState,
    };
  }
  async loadWriteSpecContext(): Promise<WriteSpecContextDto> {
    const repo = this.repo(),
      config = this.loadConfig(),
      ev = this.readEventPayload(),
      num = new IssueNumber(
        Number(
          this.env.STAGE_ISSUE_NUMBER || ev?.issue?.issueNumber.getValue(),
        ),
      ),
      eventAction = (
        this.env.STAGE_EVENT_ACTION ||
        ev?.action?.getValue() ||
        "labeled"
      )
        .trim()
        .toLowerCase(),
      triggerLabel =
        this.env.STAGE_TRIGGER_LABEL || ev?.label?.getValue() || "";
    const [{ dto, raw, events, fromEvent }, issueComments] = await Promise.all([
      this.resolveTriggerIssue(repo, num, ev, triggerLabel),
      eventAction !== "labeled"
        ? Promise.resolve<ClientIssueCommentDto[]>([])
        : this.fetchIssueComments(repo, num),
    ]);
    const h =
      !fromEvent && raw.subIssueCount === undefined
        ? await this.fetchHierarchy(repo, num)
        : null;
    const reloadLatestState = async (): Promise<WriteSpecLatestStateDto> => {
      const fresh = await this.fetchIssue(repo, num),
        names = fresh.dto.labels.map((l) => l.getValue()),
        freshEvents = needsEventsForDisambiguation(names)
          ? await this.fetchIssueEvents(repo, num)
          : [];
      const issue =
        freshEvents.length > 0
          ? this.toIssueDto(
              repo,
              {
                number: fresh.raw.issueNumber.getValue(),
                title: fresh.raw.title?.getValue(),
                body: fresh.raw.body?.getValue(),
                state: fresh.raw.state,
                labels: names,
              },
              freshEvents,
            )
          : fresh.dto;
      return {
        issue,
        hasParent: new FlagVo(Boolean(fresh.raw.hasParent?.getValue())),
        subIssueCount: new CountVo(fresh.raw.subIssueCount?.getValue() ?? 0),
        issueEvents: freshEvents,
      };
    };
    return {
      issue: dto,
      hasParent: h ? Boolean(h.parent) : Boolean(raw.hasParent?.getValue()),
      subIssueCount: h
        ? h.subIssues.length
        : (raw.subIssueCount?.getValue() ?? 0),
      issueEvents: events,
      config,
      eventAction,
      issueComments,
      reloadLatestState,
    };
  }
  async loadImplementContext(): Promise<ImplementContextDto> {
    const repo = this.repo(),
      config = this.loadConfig(),
      ev = this.readEventPayload(),
      num = new IssueNumber(
        Number(
          this.env.STAGE_ISSUE_NUMBER || ev?.issue?.issueNumber.getValue(),
        ),
      ),
      triggerLabel =
        this.env.STAGE_TRIGGER_LABEL || ev?.label?.getValue() || "";
    const [{ dto, raw, fromEvent }, comments, defaultBranch] =
      await Promise.all([
        this.resolveTriggerIssue(repo, num, ev, triggerLabel),
        this.fetchIssueComments(repo, num),
        this.resolveDefaultBranch(repo, ev),
      ]);
    const h =
      !fromEvent || raw.hasParent?.getValue()
        ? await this.fetchHierarchy(repo, num)
        : null;
    const parentEvents =
      h?.parent &&
      needsEventsForDisambiguation(h.parent.labels.map((l) => l.getValue()))
        ? await this.fetchIssueEvents(repo, h.parent.issueNumber).catch(
            () => [],
          )
        : undefined;
    const projectBranchExists = h?.parent
      ? await this.fetchBranchExists(
          repo,
          this.branchLogic.expandPattern(
            config.branches.projectBase.getValue(),
            h.parent.issueNumber,
          ),
        )
      : false;
    const detectReviewResume: NonNullable<
      ImplementContextDto["detectReviewResume"]
    > = async (workingBranch) => {
      const openPr = await this.prApi.findOpenByHead(repo, workingBranch);
      if (!openPr) return null;
      const prNum = openPr.pullRequestNumber;
      const [reviews, inlineComments, prComments] = await Promise.all([
        this.listTrustedReviews(repo, prNum),
        this.listTrustedReviewComments(repo, prNum),
        this.prApi
          .listComments(repo, prNum)
          .then((cs) => this.filterTrusted(repo, cs, this.prApi)),
      ]);
      const targetReview = this.prMergeLogic.selectPendingRevisionReview({
        reviews,
        prComments,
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
      issue: dto,
      config,
      defaultBranch,
      parentIssueNumber: h?.parent?.issueNumber ?? null,
      parentLabels: h?.parent?.labels,
      parentEvents,
      projectBranchExists,
      issueComments: comments,
      commitAuthor: this.commitAuthor(),
      runUrl: this.runUrl(repo),
      artifactDir: this.env.STAGE_ARTIFACT_DIR?.trim() || undefined,
      reloadLatestIssue: async () => (await this.fetchIssue(repo, num)).dto,
      reloadIssueBody: async () =>
        (await this.fetchIssue(repo, num)).dto.body.getValue(),
      detectReviewResume,
    };
  }
  private readPreparedBundle(artifactDir: string): ImplementThinkStageInputDto {
    const paths = resolveImplementArtifactPaths(artifactDir);
    if (!existsSync(paths.contextPath))
      throw new Error(`Missing prepare context artifact: ${paths.contextPath}`);
    const raw = JSON.parse(readFileSync(paths.contextPath, "utf8")) as Record<
      string,
      unknown
    >;
    const repo = new RepositorySlug(String(raw.repository ?? "")),
      issueNumber = Number(raw.issueNumber),
      rawIssue = (raw.issue ?? {}) as {
        state?: string;
        title?: string;
        body?: string;
        labels?: readonly string[];
      },
      issue = this.toIssueDto(repo, {
        number: issueNumber,
        title: rawIssue.title ?? "",
        body: rawIssue.body ?? "",
        state: rawIssue.state ?? "open",
        labels: Array.isArray(rawIssue.labels) ? rawIssue.labels : [],
      }),
      config = this.configLogic.normalizeConfig(
        (raw.config ?? {}) as Readonly<Record<string, unknown>>,
      ),
      rawResume = raw.resume as {
        pullRequestNumber?: number;
        targetReview?: unknown;
        inlineComments?: readonly unknown[];
        reviewFeedbackMarkdown?: string;
        iteration?: number;
      } | null,
      resume: ImplementReviewResumeDto | null =
        rawResume && typeof rawResume.pullRequestNumber === "number"
          ? {
              pullRequestNumber: new PullRequestNumber(
                rawResume.pullRequestNumber,
              ),
              targetReview: rehydrateReview(rawResume.targetReview),
              inlineComments: Array.isArray(rawResume.inlineComments)
                ? rawResume.inlineComments.map(rehydrateReviewComment)
                : [],
              reviewFeedbackMarkdown: new TextVo(
                rawResume.reviewFeedbackMarkdown ?? "",
              ),
              iteration: toCount(rawResume.iteration ?? 1),
            }
          : null,
      commitAuthor =
        GitAuthorVo.fromPlain(
          raw.commitAuthor as { name?: unknown; email?: unknown } | null,
        ) ?? undefined;
    const context: ImplementStageContextDto & ImplementReloadableContext = {
      issue,
      config,
      defaultBranch: new BranchName(String(raw.defaultBranch || "main")),
      parentIssueNumber:
        typeof raw.parentIssueNumber === "number"
          ? new IssueNumber(raw.parentIssueNumber)
          : null,
      issueComments: Array.isArray(raw.issueComments)
        ? raw.issueComments.map(rehydrateComment)
        : [],
      commitAuthor,
      runUrl: new TextVo(
        typeof raw.runUrl === "string" && raw.runUrl
          ? raw.runUrl
          : this.runUrl(repo),
      ),
      artifactDir: new TextVo(artifactDir),
      reloadLatestIssue: async () =>
        (await this.fetchIssue(repo, issue.issueNumber)).dto,
    };
    const prepared: ImplementPrepareDto = {
      outcome:
        raw.outcome === "escalated_wait"
          ? ImplementPrepareOutcomeVo.EscalatedWait
          : raw.outcome === "skipped"
            ? ImplementPrepareOutcomeVo.Skipped
            : ImplementPrepareOutcomeVo.Ready,
      workingBranch:
        typeof raw.workingBranch === "string" && raw.workingBranch
          ? new BranchName(raw.workingBranch)
          : null,
      baseBranch:
        typeof raw.baseBranch === "string" && raw.baseBranch
          ? new BranchName(raw.baseBranch)
          : null,
      isProjectBranch: new FlagVo(Boolean(raw.isProjectBranch)),
      lockKey: new TextVo(String(raw.lockKey ?? "")),
      baseSha:
        typeof raw.baseSha === "string" && raw.baseSha
          ? CommitSha.of(raw.baseSha)
          : null,
      expectedRemote:
        typeof raw.expectedRemote === "string" && raw.expectedRemote
          ? CommitSha.of(raw.expectedRemote)
          : null,
      resume,
      resumeDiff: new TextVo(
        typeof raw.resumeDiff === "string" ? raw.resumeDiff : "",
      ),
      currentIssueBody:
        typeof raw.currentIssueBody === "string"
          ? new BodyVo(raw.currentIssueBody)
          : issue.body,
      pullRequestNumber:
        typeof raw.pullRequestNumber === "number"
          ? new PullRequestNumber(raw.pullRequestNumber)
          : (resume?.pullRequestNumber ?? null),
      contextJson: new TextVo(JSON.stringify(raw)),
      parentIssueNumber: context.parentIssueNumber ?? null,
      escalationReason:
        typeof raw.escalationReason === "string"
          ? new TextVo(raw.escalationReason)
          : null,
      escalationStatus:
        typeof raw.escalationStatus === "string" && raw.escalationStatus
          ? new KanbanStatus(raw.escalationStatus as KanbanStatus["value"])
          : null,
    };
    return { context, prepared };
  }
  async loadImplementThinkInput(): Promise<ImplementThinkStageInputDto> {
    const dir = (this.env.STAGE_ARTIFACT_DIR ?? "").trim();
    if (!dir)
      throw new Error("STAGE_ARTIFACT_DIR is required for implement-think.");
    return this.readPreparedBundle(dir);
  }
  async loadImplementApplyInput(): Promise<ImplementApplyStageInputDto> {
    const dir = (this.env.STAGE_ARTIFACT_DIR ?? "").trim();
    if (!dir)
      throw new Error("STAGE_ARTIFACT_DIR is required for implement-apply.");
    const { context, prepared } = this.readPreparedBundle(dir);
    if (prepared.outcome.equals(ImplementPrepareOutcomeVo.EscalatedWait)) {
      return { context, prepared, thought: null };
    }
    const thinkJobResult = (this.env.STAGE_THINK_JOB_RESULT ?? "").trim();
    if (thinkJobResult && thinkJobResult !== "success") {
      return {
        context,
        prepared,
        thought: null,
        thinkFailedReason: new TextVo(
          `Think job completed with status "${thinkJobResult}".`,
        ),
      };
    }
    const paths = resolveImplementArtifactPaths(dir);
    if (!existsSync(paths.patchPath) || !existsSync(paths.thinkResultPath)) {
      return {
        context,
        prepared,
        thought: null,
        thinkFailedReason: new TextVo(
          "Missing Think patch or result JSON artifact.",
        ),
      };
    }
    let rawPatch: unknown,
      rawThinkText = "",
      rawThink: unknown;
    try {
      rawThinkText = readFileSync(paths.thinkResultPath, "utf8");
      rawThink = JSON.parse(rawThinkText);
      rawPatch = JSON.parse(readFileSync(paths.patchPath, "utf8"));
    } catch (err) {
      return {
        context,
        prepared,
        thought: null,
        thinkFailedReason: new TextVo(
          err instanceof Error
            ? err.message
            : "Malformed Think JSON artifacts.",
        ),
      };
    }
    const parsedThink = parseThinkResult(rawThink);
    if (!parsedThink.success) {
      return {
        context,
        prepared,
        thought: null,
        thinkFailedReason: new TextVo(
          parsedThink.message ?? "Invalid ThinkResult JSON schema.",
        ),
      };
    }
    if (!parsedThink.data) {
      return {
        context,
        prepared,
        thought: null,
        thinkFailedReason: new TextVo("Invalid ThinkResult JSON schema."),
      };
    }
    if (
      typeof rawPatch !== "object" ||
      rawPatch === null ||
      Array.isArray(rawPatch)
    ) {
      return {
        context,
        prepared,
        thought: null,
        thinkFailedReason: new TextVo("Patch artifact must be a JSON object."),
      };
    }
    const p = rawPatch as Record<string, unknown>;
    if (
      typeof p.baseSha !== "string" ||
      typeof p.patch !== "string" ||
      !Array.isArray(p.changedFiles) ||
      !p.changedFiles.every((f) => typeof f === "string") ||
      !Array.isArray(p.modeChanges)
    ) {
      return {
        context,
        prepared,
        thought: null,
        thinkFailedReason: new TextVo("Invalid PatchArtifact JSON structure."),
      };
    }
    const modeChanges: PatchModeChangeDto[] = [];
    for (const entry of p.modeChanges) {
      if (
        typeof entry !== "object" ||
        entry === null ||
        typeof (entry as Record<string, unknown>).path !== "string" ||
        typeof (entry as Record<string, unknown>).oldMode !== "string" ||
        typeof (entry as Record<string, unknown>).newMode !== "string"
      ) {
        return {
          context,
          prepared,
          thought: null,
          thinkFailedReason: new TextVo(
            "Invalid modeChanges entry in PatchArtifact.",
          ),
        };
      }
      const mc = entry as { path: string; oldMode: string; newMode: string };
      modeChanges.push({
        path: new TextVo(mc.path),
        oldMode: new TextVo(mc.oldMode),
        newMode: new TextVo(mc.newMode),
      });
    }
    const allowedReplyIds = prepared.resume
      ? this.prMergeLogic
          .selectRevisionReplyTargetComments(
            prepared.resume.inlineComments,
            prepared.resume.targetReview.id,
          )
          .map((c) => c.id.getValue())
      : [];
    return {
      context,
      prepared,
      thought: {
        artifact: {
          baseSha: CommitSha.of(p.baseSha),
          patch: new TextVo(p.patch),
          changedFiles: (p.changedFiles as string[]).map((f) => new TextVo(f)),
          modeChanges,
        },
        thinkResult: parsedThink.data,
        resultJson: new TextVo(rawThinkText),
        verifiedChecklistIndices: Array.isArray(p.verifiedChecklistIndices)
          ? p.verifiedChecklistIndices
              .filter(
                (n): n is number => Number.isInteger(n) && (n as number) >= 0,
              )
              .map((n) => new CountVo(n))
          : [],
        unmetRequiredIndices: Array.isArray(p.unmetRequiredIndices)
          ? p.unmetRequiredIndices
              .filter(
                (n): n is number => Number.isInteger(n) && (n as number) >= 0,
              )
              .map((n) => new CountVo(n))
          : [],
        qualityGateErrorMessage:
          typeof p.qualityGateErrorMessage === "string" &&
          p.qualityGateErrorMessage
            ? new TextVo(p.qualityGateErrorMessage)
            : null,
        agentErrorMessage:
          typeof p.agentErrorMessage === "string" && p.agentErrorMessage
            ? new TextVo(p.agentErrorMessage)
            : null,
        revisionSummary: this.parseRevisionSummaryOrNull(
          p.revisionSummary,
          allowedReplyIds,
        ),
      },
    };
  }
  private async resolvePrBundle(
    repo: RepositorySlug,
    ev: ClientEventPayloadDto | null,
    issueKeyPrefix: TextVo,
    opts: {
      readonly requireMergeable?: boolean;
      readonly includeLinkedComments?: boolean;
    } = {},
  ): Promise<{
    pr: PullRequestContextDto;
    prState: ClientItemStateDto;
    mergeable: boolean | null;
    mergeableState: string | null;
    prMerged: boolean | null;
    linkedIssue: IssueContextDto | null;
    linkedIssueComments: ClientIssueCommentDto[];
  }> {
    const prNum = new PullRequestNumber(
        Number(
          this.env.STAGE_PR_NUMBER ||
            ev?.pullRequest?.pullRequestNumber.getValue(),
        ),
      ),
      evPr = ev?.pullRequest?.pullRequestNumber.equals(prNum)
        ? ev.pullRequest
        : null,
      evHead = evPr?.headBranch ?? null,
      evBase = evPr?.baseBranch ?? null,
      canUseEventPr =
        evPr !== null &&
        evHead !== null &&
        evBase !== null &&
        (!opts.requireMergeable ||
          evPr.mergeable !== null ||
          evPr.merged?.getValue() === true);
    const raw: ClientPullRequestDto =
      canUseEventPr && evPr && evHead && evBase
        ? {
            pullRequestNumber: prNum,
            state: evPr.state ?? ItemStateVo.Open,
            title: evPr.title ?? new TextVo(""),
            body: evPr.body ?? new BodyVo(""),
            headBranch: evHead,
            baseBranch: evBase,
            labels: evPr.labels,
            mergeable: evPr.mergeable,
            mergeableState: evPr.mergeableState,
            merged: evPr.merged,
          }
        : await this.prApi.get(repo, prNum);
    const linkedNum = this.prMergeLogic.extractLinkedIssueNumber(
        raw.body.getValue(),
        issueKeyPrefix.getValue(),
      ),
      pr: PullRequestContextDto = {
        repository: repo,
        pullRequestNumber: prNum,
        linkedIssueNumber: linkedNum,
        headBranch: raw.headBranch,
        baseBranch: raw.baseBranch,
        title: raw.title,
        body: raw.body,
        labels: raw.labels,
      };
    if (!linkedNum)
      return {
        pr,
        prState: raw.state,
        mergeable: raw.mergeable?.getValue() ?? null,
        mergeableState: raw.mergeableState?.getValue() ?? null,
        prMerged: raw.merged?.getValue() ?? null,
        linkedIssue: null,
        linkedIssueComments: [],
      };
    const [iss, linkedIssueComments] = await Promise.all([
      this.fetchIssue(repo, linkedNum),
      opts.includeLinkedComments === false
        ? Promise.resolve<ClientIssueCommentDto[]>([])
        : this.fetchIssueComments(repo, linkedNum),
    ]);
    return {
      pr,
      prState: raw.state,
      mergeable: raw.mergeable?.getValue() ?? null,
      mergeableState: raw.mergeableState?.getValue() ?? null,
      prMerged: raw.merged?.getValue() ?? null,
      linkedIssue: iss.dto,
      linkedIssueComments,
    };
  }
  async loadEvaluateGateContext(): Promise<EvaluateGateReloadableContext> {
    const repo = this.repo(),
      ev = this.readEventPayload(),
      config = await this.loadPrStageConfig(repo, ev),
      b = await this.resolvePrBundle(repo, ev, config.issueKeyPrefix),
      defaultBranch = await this.resolveDefaultBranch(repo, ev);
    return {
      pullRequest: b.pr,
      linkedIssue: b.linkedIssue,
      linkedIssueComments: b.linkedIssueComments,
      config,
      defaultBranch,
      runUrl: new TextVo(this.runUrl(repo)),
      reloadLatestState: async () => {
        const [pr, linked] = await Promise.all([
          this.prApi.get(repo, b.pr.pullRequestNumber),
          b.pr.linkedIssueNumber
            ? this.fetchIssue(repo, b.pr.linkedIssueNumber)
            : null,
        ]);
        return {
          pullRequestState: pr.state,
          pullRequestLabels: pr.labels,
          linkedIssue: linked?.dto ?? null,
        };
      },
    };
  }
  async loadRevisePrContext(): Promise<
    RevisePrContextDto & RevisePrReloadableContext
  > {
    const repo = this.repo(),
      ev = this.readEventPayload();
    await this.assertTrustedReviewTrigger(repo);
    const config = await this.loadPrStageConfig(repo, ev),
      b = await this.resolvePrBundle(repo, ev, config.issueKeyPrefix),
      prNum = b.pr.pullRequestNumber;
    const [reviews, inlineComments] = await Promise.all([
      this.listTrustedReviews(repo, prNum),
      this.listTrustedReviewComments(repo, prNum),
    ]);
    return {
      pullRequest: b.pr,
      prState: b.prState,
      linkedIssue: b.linkedIssue,
      linkedIssueComments: b.linkedIssueComments,
      config,
      reviews,
      inlineComments,
      targetReviewId: this.env.STAGE_REVIEW_ID
        ? toCount(Number(this.env.STAGE_REVIEW_ID))
        : null,
      commitAuthor: this.commitAuthor(),
      runUrl: new TextVo(this.runUrl(repo)),
      artifactDir: this.env.STAGE_ARTIFACT_DIR?.trim()
        ? new TextVo(this.env.STAGE_ARTIFACT_DIR.trim())
        : undefined,
      reloadLatestState: this.revisePrReloader(
        repo,
        prNum,
        b.pr.linkedIssueNumber,
      ),
    };
  }
  /** revise-pr の apply が書き込み直前に PR / 紐付き Issue の最新状態を取得する関数を作る。 */
  private revisePrReloader(
    repo: RepositorySlug,
    prNum: PullRequestNumber,
    linkedIssueNumber: IssueNumber | null | undefined,
  ): () => Promise<RevisePrLatestStateDto> {
    return async () => {
      const [pr, linked] = await Promise.all([
        this.prApi.get(repo, prNum),
        linkedIssueNumber ? this.fetchIssue(repo, linkedIssueNumber) : null,
      ]);
      return {
        prState: pr.state,
        headSha: pr.headSha ?? null,
        linkedIssue: linked?.dto ?? null,
      };
    };
  }
  private parseThinkAndPatchArtifacts(
    patchPath: string,
    thinkResultPath: string,
  ):
    | {
        readonly ok: true;
        readonly artifact: PatchArtifactDto;
        readonly thinkResult: ThinkResultDto;
        readonly rawPatchRecord: Record<string, unknown>;
      }
    | { readonly ok: false; readonly reason: string } {
    if (!existsSync(patchPath) || !existsSync(thinkResultPath)) {
      return {
        ok: false,
        reason: "Missing Think patch or result JSON artifact.",
      };
    }
    let rawThink: unknown, rawPatch: unknown;
    try {
      rawThink = JSON.parse(readFileSync(thinkResultPath, "utf8"));
      rawPatch = JSON.parse(readFileSync(patchPath, "utf8"));
    } catch (err) {
      return {
        ok: false,
        reason:
          err instanceof Error
            ? err.message
            : "Malformed Think JSON artifacts.",
      };
    }
    const parsedThink = parseThinkResult(rawThink);
    if (!parsedThink.success) {
      return {
        ok: false,
        reason: parsedThink.message ?? "Invalid ThinkResult JSON schema.",
      };
    }
    if (!parsedThink.data) {
      return { ok: false, reason: "Invalid ThinkResult JSON schema." };
    }
    if (
      typeof rawPatch !== "object" ||
      rawPatch === null ||
      Array.isArray(rawPatch)
    ) {
      return { ok: false, reason: "Patch artifact must be a JSON object." };
    }
    const p = rawPatch as Record<string, unknown>;
    if (
      typeof p.baseSha !== "string" ||
      typeof p.patch !== "string" ||
      !Array.isArray(p.changedFiles) ||
      !p.changedFiles.every((f) => typeof f === "string") ||
      !Array.isArray(p.modeChanges)
    ) {
      return { ok: false, reason: "Invalid PatchArtifact JSON structure." };
    }
    const modeChanges: PatchModeChangeDto[] = [];
    for (const entry of p.modeChanges) {
      if (
        typeof entry !== "object" ||
        entry === null ||
        typeof (entry as Record<string, unknown>).path !== "string" ||
        typeof (entry as Record<string, unknown>).oldMode !== "string" ||
        typeof (entry as Record<string, unknown>).newMode !== "string"
      ) {
        return {
          ok: false,
          reason: "Invalid modeChanges entry in PatchArtifact.",
        };
      }
      const mc = entry as { path: string; oldMode: string; newMode: string };
      modeChanges.push({
        path: new TextVo(mc.path),
        oldMode: new TextVo(mc.oldMode),
        newMode: new TextVo(mc.newMode),
      });
    }
    return {
      ok: true,
      artifact: {
        baseSha: CommitSha.of(p.baseSha),
        patch: new TextVo(p.patch),
        changedFiles: (p.changedFiles as string[]).map((f) => new TextVo(f)),
        modeChanges,
      },
      thinkResult: parsedThink.data,
      rawPatchRecord: p,
    };
  }
  private readRevisePrBundle(artifactDir: string): RevisePrThinkStageInputDto {
    const paths = resolveRevisePrArtifactPaths(artifactDir);
    if (!existsSync(paths.contextPath))
      throw new Error(
        `Missing revise-pr context artifact: ${paths.contextPath}`,
      );
    const raw = JSON.parse(readFileSync(paths.contextPath, "utf8")) as Record<
      string,
      unknown
    >;
    const repo = new RepositorySlug(
        String(raw.repository || this.repo().getValue()),
      ),
      prNum = new PullRequestNumber(Number(raw.prNumber)),
      config = this.configLogic.normalizeConfig(
        (raw.config ?? {}) as Readonly<Record<string, unknown>>,
      ),
      prBody = typeof raw.prBody === "string" ? raw.prBody : "",
      rawLinked = raw.linkedIssue as {
        issueNumber?: number;
        state?: string;
        title?: string;
        body?: string;
        labels?: readonly string[];
      } | null,
      linkedIssue =
        rawLinked && typeof rawLinked.issueNumber === "number"
          ? this.toIssueDto(repo, {
              number: rawLinked.issueNumber,
              title: rawLinked.title ?? "",
              body: rawLinked.body ?? "",
              state: rawLinked.state ?? "open",
              labels: Array.isArray(rawLinked.labels) ? rawLinked.labels : [],
            })
          : null,
      commitAuthor =
        GitAuthorVo.fromPlain(
          raw.commitAuthor as { name?: unknown; email?: unknown } | null,
        ) ?? undefined;
    const context: RevisePrContextDto & RevisePrReloadableContext = {
      pullRequest: {
        repository: repo,
        pullRequestNumber: prNum,
        linkedIssueNumber:
          linkedIssue?.issueNumber ??
          this.prMergeLogic.extractLinkedIssueNumber(
            prBody,
            config.issueKeyPrefix.getValue(),
          ),
        headBranch: new BranchName(String(raw.headRef ?? "")),
        baseBranch: new BranchName(String(raw.baseRef ?? "main")),
        title: new TextVo(typeof raw.prTitle === "string" ? raw.prTitle : ""),
        body: new BodyVo(prBody),
        labels: Array.isArray(raw.prLabels)
          ? raw.prLabels
              .filter((l): l is string => typeof l === "string")
              .map((l) => new LabelName(l))
          : [],
      },
      prState: toState(typeof raw.prState === "string" ? raw.prState : "open"),
      linkedIssue,
      linkedIssueComments: Array.isArray(raw.linkedIssueComments)
        ? raw.linkedIssueComments.map(rehydrateComment)
        : [],
      config,
      reviews: Array.isArray(raw.reviews)
        ? raw.reviews.map(rehydrateReview)
        : [],
      inlineComments: Array.isArray(raw.inlineComments)
        ? raw.inlineComments.map(rehydrateReviewComment)
        : [],
      targetReviewId: toOptCount(raw.targetReviewId),
      commitAuthor,
      runUrl: new TextVo(
        typeof raw.runUrl === "string" && raw.runUrl
          ? raw.runUrl
          : this.runUrl(repo),
      ),
      artifactDir: new TextVo(artifactDir),
      reloadLatestState: this.revisePrReloader(
        repo,
        prNum,
        linkedIssue?.issueNumber ??
          this.prMergeLogic.extractLinkedIssueNumber(
            prBody,
            config.issueKeyPrefix.getValue(),
          ),
      ),
    };
    const prepared: RevisePrPrepareDto = {
      outcome:
        raw.outcome === "escalated_wait"
          ? RevisePrPrepareOutcomeVo.EscalatedWait
          : raw.outcome === "skipped"
            ? RevisePrPrepareOutcomeVo.Skipped
            : RevisePrPrepareOutcomeVo.Ready,
      iteration: toCount(raw.iteration ?? 1),
      maxIterations: toCount(raw.maxIterations ?? 3),
      feedbackMarkdown: new TextVo(
        typeof raw.feedbackMarkdown === "string" ? raw.feedbackMarkdown : "",
      ),
      expectedRemote:
        typeof raw.headSha === "string" && raw.headSha
          ? CommitSha.of(raw.headSha)
          : null,
      contextJson: new TextVo(JSON.stringify(raw)),
      escalationReason:
        typeof raw.escalationReason === "string"
          ? new TextVo(raw.escalationReason)
          : null,
    };
    return { context, prepared };
  }
  async loadRevisePrThinkInput(): Promise<RevisePrThinkStageInputDto> {
    const dir = (this.env.STAGE_ARTIFACT_DIR ?? "").trim();
    if (!dir)
      throw new Error("STAGE_ARTIFACT_DIR is required for revise-pr-think.");
    return this.readRevisePrBundle(dir);
  }
  async loadRevisePrApplyInput(): Promise<RevisePrApplyStageInputDto> {
    const dir = (this.env.STAGE_ARTIFACT_DIR ?? "").trim();
    if (!dir)
      throw new Error("STAGE_ARTIFACT_DIR is required for revise-pr-apply.");
    const { context, prepared } = this.readRevisePrBundle(dir);
    if (prepared.outcome.equals(RevisePrPrepareOutcomeVo.EscalatedWait)) {
      return { context, prepared, patch: null };
    }
    const thinkJobResult = (this.env.STAGE_THINK_JOB_RESULT ?? "").trim();
    if (thinkJobResult && thinkJobResult !== "success") {
      return {
        context,
        prepared,
        patch: null,
        thinkFailedReason: new TextVo(
          `Think job completed with status "${thinkJobResult}".`,
        ),
      };
    }
    const paths = resolveRevisePrArtifactPaths(dir);
    const parsed = this.parseThinkAndPatchArtifacts(
      paths.patchPath,
      paths.thinkResultPath,
    );
    if (!parsed.ok) {
      return {
        context,
        prepared,
        patch: null,
        thinkFailedReason: new TextVo(parsed.reason),
      };
    }
    const p = parsed.rawPatchRecord,
      targetRev =
        (context.targetReviewId
          ? context.reviews.find((r) => r.id.equals(context.targetReviewId))
          : undefined) ??
        context.reviews
          .filter(
            (r) =>
              r.state?.equals(PullRequestReviewStateVo.ChangesRequested) &&
              !this.kanbanLogic.isBotLogin(r.user?.login, r.user?.type),
          )
          .at(-1),
      allowedReplyIds = this.prMergeLogic
        .selectRevisionReplyTargetComments(
          context.inlineComments,
          targetRev?.id ?? context.targetReviewId,
        )
        .map((c) => c.id.getValue()),
      revisionSummary = this.parseRevisionSummaryOrNull(
        p.revisionSummary,
        allowedReplyIds,
      ),
      qualityGateErrorMessage =
        typeof p.qualityGateErrorMessage === "string" &&
        p.qualityGateErrorMessage
          ? new TextVo(p.qualityGateErrorMessage)
          : null;
    return {
      context: {
        ...context,
        revisionSummary,
        thinkResult: parsed.thinkResult,
        qualityGateErrorMessage,
      },
      prepared,
      patch: parsed.artifact,
    };
  }
  private parseRevisionSummaryOrNull(
    raw: unknown,
    allowedReplyIds: Iterable<number>,
  ): RevisionSummaryDto | null {
    const parsed = parseRevisionSummary(raw);
    return parsed.success && parsed.data
      ? filterRevisionReplies(parsed.data, allowedReplyIds)
      : null;
  }
  /** promote-release の apply が書き込み直前に PR・承認 commitId・紐付き Issue の最新状態を取得する関数を作る。 */
  private promoteReleaseReloader(
    repo: RepositorySlug,
    prNum: PullRequestNumber,
    linkedIssueNumber: IssueNumber | null | undefined,
  ): () => Promise<PromoteReleaseLatestStateDto> {
    return async () => {
      const [pr, reviews, linked] = await Promise.all([
        this.prApi.get(repo, prNum),
        this.listTrustedReviews(repo, prNum),
        linkedIssueNumber ? this.fetchIssue(repo, linkedIssueNumber) : null,
      ]);
      // 最新の有効な（write+ による）APPROVED レビュー。後続の CHANGES_REQUESTED / DISMISSED で失効する。
      let approved: CommitSha | null = null;
      for (const r of reviews) {
        const st = r.state;
        if (st?.equals(PullRequestReviewStateVo.Approved))
          approved = r.commitId ?? null;
        else if (
          st?.equals(PullRequestReviewStateVo.ChangesRequested) ||
          st?.equals(PullRequestReviewStateVo.Dismissed)
        )
          approved = null;
      }
      return {
        prState: pr.state,
        headSha: pr.headSha ?? null,
        approvedCommitId: approved,
        linkedIssue: linked?.dto ?? null,
        prLabels: pr.labels,
        prMerged: pr.merged ?? null,
      };
    };
  }
  async loadPromoteReleaseContext(): Promise<
    PromoteReleaseContextDto & PromoteReleaseReloadableContext
  > {
    const repo = this.repo(),
      ev = this.readEventPayload();
    await this.assertTrustedReviewTrigger(repo);
    const config = await this.loadPrStageConfig(repo, ev),
      [b, defaultBranch] = await Promise.all([
        this.resolvePrBundle(repo, ev, config.issueKeyPrefix, {
          requireMergeable: true,
          includeLinkedComments: false,
        }),
        this.resolveDefaultBranch(repo, ev),
      ]),
      rawAuthFlag = (
        this.env.STAGE_CONFLICT_AI_ENABLED ??
        this.env.STAGE_HAS_ANTHROPIC_AUTH ??
        ""
      ).trim();
    return {
      pullRequest: b.pr,
      prState: b.prState,
      linkedIssue: b.linkedIssue,
      config,
      defaultBranch,
      mergeable: b.mergeable,
      mergeableState: b.mergeableState,
      prMerged: b.prMerged,
      hasAnthropicAuth:
        rawAuthFlag === "true"
          ? true
          : rawAuthFlag === "false"
            ? false
            : undefined,
      commitAuthor: this.commitAuthor(),
      runUrl: this.runUrl(repo),
      artifactDir: this.env.STAGE_ARTIFACT_DIR?.trim() || undefined,
      reloadLatestState: this.promoteReleaseReloader(
        repo,
        b.pr.pullRequestNumber,
        b.pr.linkedIssueNumber,
      ),
      loadParentAdvanceContext: () =>
        b.linkedIssue
          ? this.buildParentAdvanceContext(
              repo,
              config,
              b.linkedIssue.issueNumber,
              defaultBranch,
              ev,
            )
          : Promise.resolve(null),
    };
  }
  private readPromoteReleaseBundle(
    artifactDir: string,
    attachParentLoader: boolean,
  ): PromoteReleaseThinkStageInputDto {
    const paths = resolvePromoteReleaseArtifactPaths(artifactDir);
    if (!existsSync(paths.contextPath))
      throw new Error(
        `Missing promote-release context artifact: ${paths.contextPath}`,
      );
    const raw = JSON.parse(readFileSync(paths.contextPath, "utf8")) as Record<
      string,
      unknown
    >;
    const repo = new RepositorySlug(
        String(raw.repository || this.repo().getValue()),
      ),
      prNum = new PullRequestNumber(Number(raw.prNumber)),
      config = this.configLogic.normalizeConfig(
        (raw.config ?? {}) as Readonly<Record<string, unknown>>,
      ),
      defaultBranch = new BranchName(String(raw.defaultBranch || "main")),
      prBody = typeof raw.prBody === "string" ? raw.prBody : "",
      rawLinked = raw.linkedIssue as {
        issueNumber?: number;
        state?: string;
        title?: string;
        body?: string;
        labels?: readonly string[];
      } | null,
      linkedIssue =
        rawLinked && typeof rawLinked.issueNumber === "number"
          ? this.toIssueDto(repo, {
              number: rawLinked.issueNumber,
              title: rawLinked.title ?? "",
              body: rawLinked.body ?? "",
              state: rawLinked.state ?? "open",
              labels: Array.isArray(rawLinked.labels) ? rawLinked.labels : [],
            })
          : null,
      commitAuthor =
        GitAuthorVo.fromPlain(
          raw.commitAuthor as { name?: unknown; email?: unknown } | null,
        ) ?? undefined;
    const context: PromoteReleaseStageContextDto &
      PromoteReleaseReloadableContext & {
        readonly loadParentAdvanceContext?: () => Promise<AdvanceParentProjectContextDto | null>;
      } = {
      pullRequest: {
        repository: repo,
        pullRequestNumber: prNum,
        linkedIssueNumber:
          linkedIssue?.issueNumber ??
          this.prMergeLogic.extractLinkedIssueNumber(
            prBody,
            config.issueKeyPrefix.getValue(),
          ),
        headBranch: new BranchName(String(raw.headRef ?? "")),
        baseBranch: new BranchName(String(raw.baseRef ?? "main")),
        title: new TextVo(typeof raw.prTitle === "string" ? raw.prTitle : ""),
        body: new BodyVo(prBody),
        labels: Array.isArray(raw.prLabels)
          ? raw.prLabels
              .filter((l): l is string => typeof l === "string")
              .map((l) => new LabelName(l))
          : [],
      },
      prState: toState(typeof raw.prState === "string" ? raw.prState : "open"),
      linkedIssue,
      config,
      defaultBranch,
      mergeable:
        typeof raw.mergeable === "boolean" ? new FlagVo(raw.mergeable) : null,
      mergeableState:
        typeof raw.mergeableState === "string"
          ? PullRequestMergeableStateVo.fromNullable(raw.mergeableState)
          : null,
      prMerged:
        typeof raw.prMerged === "boolean" ? new FlagVo(raw.prMerged) : null,
      commitAuthor,
      runUrl: new TextVo(
        typeof raw.runUrl === "string" && raw.runUrl
          ? raw.runUrl
          : this.runUrl(repo),
      ),
      artifactDir: new TextVo(artifactDir),
      reloadLatestState: this.promoteReleaseReloader(
        repo,
        prNum,
        linkedIssue?.issueNumber ??
          this.prMergeLogic.extractLinkedIssueNumber(
            prBody,
            config.issueKeyPrefix.getValue(),
          ),
      ),
      ...(attachParentLoader
        ? {
            loadParentAdvanceContext: () =>
              linkedIssue
                ? this.buildParentAdvanceContext(
                    repo,
                    config,
                    linkedIssue.issueNumber,
                    defaultBranch,
                  )
                : Promise.resolve(null),
          }
        : {}),
    };
    const prepared: PromoteReleasePrepareDto = {
      outcome:
        raw.outcome === "ready_direct"
          ? PromoteReleasePrepareOutcomeVo.ReadyDirect
          : raw.outcome === "escalated_wait"
            ? PromoteReleasePrepareOutcomeVo.EscalatedWait
            : raw.outcome === "skipped"
              ? PromoteReleasePrepareOutcomeVo.Skipped
              : PromoteReleasePrepareOutcomeVo.Ready,
      directMergeError: new TextVo(
        typeof raw.directMergeError === "string" ? raw.directMergeError : "",
      ),
      rebaseClean: new FlagVo(Boolean(raw.rebaseClean)),
      conflictedFiles: Array.isArray(raw.conflictedFiles)
        ? raw.conflictedFiles
            .filter((f): f is string => typeof f === "string")
            .map((f) => new TextVo(f))
        : [],
      baseSha:
        typeof raw.baseSha === "string" && raw.baseSha
          ? CommitSha.of(raw.baseSha)
          : null,
      expectedRemote:
        typeof raw.headSha === "string" && raw.headSha
          ? CommitSha.of(raw.headSha)
          : null,
      result: null,
      contextJson: new TextVo(JSON.stringify(raw)),
      escalationReason:
        typeof raw.escalationReason === "string"
          ? new TextVo(raw.escalationReason)
          : null,
    };
    return { context, prepared };
  }
  async loadPromoteReleaseThinkInput(): Promise<PromoteReleaseThinkStageInputDto> {
    const dir = (this.env.STAGE_ARTIFACT_DIR ?? "").trim();
    if (!dir)
      throw new Error(
        "STAGE_ARTIFACT_DIR is required for promote-release-think.",
      );
    return this.readPromoteReleaseBundle(dir, false);
  }
  async loadPromoteReleaseApplyInput(): Promise<PromoteReleaseApplyStageInputDto> {
    const dir = (this.env.STAGE_ARTIFACT_DIR ?? "").trim();
    if (!dir)
      throw new Error(
        "STAGE_ARTIFACT_DIR is required for promote-release-apply.",
      );
    const { context, prepared } = this.readPromoteReleaseBundle(dir, true);
    if (
      prepared.outcome.equals(PromoteReleasePrepareOutcomeVo.ReadyDirect) ||
      prepared.outcome.equals(PromoteReleasePrepareOutcomeVo.EscalatedWait)
    ) {
      return { context, prepared, patch: null };
    }
    const thinkJobResult = (this.env.STAGE_THINK_JOB_RESULT ?? "").trim();
    if (thinkJobResult && thinkJobResult !== "success") {
      return {
        context,
        prepared,
        patch: null,
        thinkFailedReason: new TextVo(
          `Think job completed with status "${thinkJobResult}".`,
        ),
      };
    }
    const paths = resolvePromoteReleaseArtifactPaths(dir);
    const parsed = this.parseThinkAndPatchArtifacts(
      paths.patchPath,
      paths.thinkResultPath,
    );
    if (!parsed.ok) {
      return {
        context,
        prepared,
        patch: null,
        thinkFailedReason: new TextVo(parsed.reason),
      };
    }
    return {
      context: { ...context, thinkResult: parsed.thinkResult },
      prepared,
      patch: parsed.artifact,
    };
  }
  /**
   * `auto-merge-gate3` ステージの信頼境界検査。許可する場合は null、拒否する場合は理由を返す。
   * - `labeled` イベントで `auto-release:eligible` が付与された場合のみ許可（それ以外・イベント情報なしは拒否）
   * - ラベル付与者が Bot、またはリポジトリ書き込み権限（OWNER / MEMBER / COLLABORATOR 相当）を持つ場合のみ許可
   * 判定できない場合は常に拒否する（fail closed）。
   */
  async rejectUntrustedLabelTrigger(): Promise<string | null> {
    const ev = this.readEventPayload();
    if (!ev?.action?.equals(EventActionVo.Labeled) || !ev.label)
      return "Ignored: not a `labeled` event.";
    const labelName = ev.label.getValue();
    if (labelName !== LABEL_AUTO_RELEASE_ELIGIBLE)
      return `Ignored label "${labelName || "unknown"}" (only \`${LABEL_AUTO_RELEASE_ELIGIBLE}\` triggers Gate 3).`;
    const login = (ev.sender?.login?.getValue() ?? "").trim();
    if (!login) return "Ignored: label sender is unknown.";
    if (this.kanbanLogic.isBotLogin(login, ev.sender?.type?.getValue()))
      return null;
    const permission = await this.lookupPermission(
      this.repo(),
      login,
      this.prApi,
    );
    return permission.isTrusted(TRUSTED_COLLABORATOR_PERMISSIONS)
      ? null
      : `Ignored label by untrusted user "${login}" (permission=${permission.getValue()}).`;
  }
  async loadAutoMergeGate3Context(): Promise<AutoMergeGate3ContextDto> {
    const repo = this.repo(),
      ev = this.readEventPayload(),
      config = await this.loadPrStageConfig(repo, ev),
      [b, defaultBranch] = await Promise.all([
        this.resolvePrBundle(repo, ev, config.issueKeyPrefix, {
          requireMergeable: true,
          includeLinkedComments: false,
        }),
        this.resolveDefaultBranch(repo, ev),
      ]),
      prNum = b.pr.pullRequestNumber,
      [files, ciSucceeded, unresolvedReviewComments] = await Promise.all([
        this.prApi.listChangedFiles(repo, prNum),
        this.prApi.waitForHeadCiSucceeded
          ? this.prApi.waitForHeadCiSucceeded(repo, prNum)
          : this.prApi.isHeadCiSucceeded(repo, prNum),
        this.prApi.countUnresolvedReviewThreads(repo, prNum),
      ]),
      // 設定ファイル自体は protectedGlobs の内容に関わらず常に保護対象とする。
      protectedChanged = this.prMergeLogic.findProtectedPathChanges(
        files.map((f) => f.filename.getValue()).join("\n"),
        [...config.guardrails.protectedGlobs, ...CONFIG_PATH_CANDIDATES],
      );
    return {
      pullRequest: b.pr,
      prState: b.prState,
      linkedIssue: b.linkedIssue,
      config,
      defaultBranch,
      mergeable: b.mergeable,
      mergeableState: b.mergeableState,
      commitAuthor: this.commitAuthor(),
      runUrl: this.runUrl(repo),
      changedFiles: files.length,
      changedLines: files.reduce(
        (s, f) => s + f.additions.getValue() + f.deletions.getValue(),
        0,
      ),
      protectedPathChanged: protectedChanged.length > 0,
      ciSucceeded,
      unresolvedReviewComments,
      isParentProjectPr: this.isProjectIntegrationBranch(
        config.branches.projectBase.getValue(),
        b.pr.headBranch.getValue(),
      ),
      loadParentAdvanceContext: () =>
        b.linkedIssue
          ? this.buildParentAdvanceContext(
              repo,
              config,
              b.linkedIssue.issueNumber,
              defaultBranch,
              ev,
            )
          : Promise.resolve(null),
    };
  }
  /** `branches.projectBase`（例: `feature/base-issue-{{ISSUE_NUMBER}}`）に一致するブランチか。 */
  private isProjectIntegrationBranch(pattern: string, branch: string): boolean {
    const esc = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"),
      re = new RegExp(
        `^${pattern.split("{{ISSUE_NUMBER}}").map(esc).join("\\d+")}$`,
      );
    return re.test(branch);
  }
  /** `branches.*` の各パターン（`{{ISSUE_NUMBER}}` 含む）に一致するブランチから Issue 番号を取り出す。 */
  private extractIssueFromBranch(
    config: AiLoopConfigDto,
    branch: string,
  ): IssueNumber | null {
    const esc = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    for (const pattern of [
      config.branches.issue.getValue(),
      config.branches.childIssue.getValue(),
      config.branches.projectBase.getValue(),
    ]) {
      const m = new RegExp(
        `^${pattern.split("{{ISSUE_NUMBER}}").map(esc).join("(\\d+)")}$`,
      ).exec(branch);
      const n = Number(m?.[1]);
      if (Number.isSafeInteger(n) && n > 0) return new IssueNumber(n);
    }
    return null;
  }
  async resolveAcceptance(input: {
    readonly stage: string;
    readonly event: TransitionEventVo;
  }): Promise<WorkflowAcceptanceDto> {
    const repo = this.repo(),
      ev = this.readEventPayload(),
      triggerLabel =
        this.env.STAGE_TRIGGER_LABEL || ev?.label?.getValue() || "",
      prNumRaw = Number(
        this.env.STAGE_PR_NUMBER ||
          ev?.pullRequest?.pullRequestNumber.getValue() ||
          (ev?.issue?.isPullRequest.getValue()
            ? ev.issue.issueNumber.getValue()
            : 0),
      );
    let issueNum: IssueNumber | null = null,
      prNum: number | null = null,
      labels: readonly (LabelName | string)[] = [];
    if (Number.isSafeInteger(prNumRaw) && prNumRaw > 0) {
      prNum = prNumRaw;
      const config = await this.loadPrStageConfig(repo, ev),
        b = await this.resolvePrBundle(repo, ev, config.issueKeyPrefix, {
          includeLinkedComments: false,
        });
      issueNum =
        b.linkedIssue?.issueNumber ??
        this.extractIssueFromBranch(config, b.pr.headBranch.getValue());
      labels = b.linkedIssue?.labels ?? [];
      if (issueNum && !b.linkedIssue)
        labels = (await this.fetchIssue(repo, issueNum)).dto.labels;
    } else {
      const n = Number(
        this.env.STAGE_ISSUE_NUMBER || ev?.issue?.issueNumber.getValue(),
      );
      if (!Number.isSafeInteger(n) || n <= 0)
        throw new Error("lockKey を解決できません（Issue / PR 番号が不明）。");
      issueNum = new IssueNumber(n);
      labels =
        ev?.issue?.issueNumber.equals(issueNum) && ev.issue.labels.length > 0
          ? ev.issue.labels
          : (await this.fetchIssue(repo, issueNum)).dto.labels;
    }
    const lockKey = this.stateTransitionLogic.resolveLockKey({
      stage: input.stage,
      repository: repo,
      issueNumber: issueNum,
      pullRequestNumber: prNum,
    });
    const internal =
      input.event.getValue() === "workflow_dispatch" ||
      input.event.getValue() === "push" ||
      input.event.getValue().startsWith("internal.");
    const actorTrusted = ev?.sender
      ? await this.isTrustedActor(repo, ev.sender)
      : internal;
    const resolvedStatus = this.kanbanLogic.resolveLatestStatus(
      labels,
      [],
      triggerLabel,
    );
    const result = this.stateTransitionLogic.evaluateTransition({
      stage: input.stage,
      event: input.event,
      currentStatus:
        resolvedStatus ??
        (input.stage === "spec-writer" ? KanbanStatus.Backlog : null),
      actorTrusted,
    });
    return { lockKey, outcome: result.outcome };
  }
  persistDirectApplyBundle(
    input: Parameters<
      NonNullable<IWorkflowContextLoader["persistDirectApplyBundle"]>
    >[0],
  ): void {
    if (input.kind === "implement") {
      const dir = (
        input.context.artifactDir ??
        this.env.STAGE_ARTIFACT_DIR ??
        ""
      ).trim();
      if (!dir) return;
      const targetPath = resolveImplementArtifactPaths(dir).contextPath;
      if (existsSync(targetPath)) return;
      const { issue, config } = input.context;
      mkdirSync(dir, { recursive: true });
      writeFileSync(
        targetPath,
        stringifyWithVo({
          outcome: input.prepared.outcome.getValue(),
          lockKey: input.prepared.lockKey.getValue(),
          repository: issue.repository.getValue(),
          issueNumber: issue.issueNumber.getValue(),
          baseBranch: input.prepared.baseBranch?.getValue() ?? null,
          workingBranch: input.prepared.workingBranch?.getValue() ?? null,
          isProjectBranch: input.prepared.isProjectBranch.getValue(),
          baseSha: input.prepared.baseSha?.getValue() ?? null,
          expectedRemote: input.prepared.expectedRemote?.getValue() ?? null,
          pullRequestNumber:
            input.prepared.pullRequestNumber?.getValue() ?? null,
          currentIssueBody: input.prepared.currentIssueBody.getValue(),
          resumeDiff: input.prepared.resumeDiff.getValue(),
          resume: null,
          issue: {
            state: issue.state.getValue(),
            title: issue.title.getValue(),
            body: issue.body.getValue(),
            labels: issue.labels.map((l) => l.getValue()),
          },
          config,
          defaultBranch: input.context.defaultBranch.getValue(),
          parentIssueNumber:
            input.context.parentIssueNumber?.getValue() ?? null,
          issueComments: input.context.issueComments ?? [],
          commitAuthor: input.context.commitAuthor ?? null,
          runUrl: input.context.runUrl ?? null,
          escalationReason: input.prepared.escalationReason?.getValue() ?? null,
          escalationStatus: input.prepared.escalationStatus?.getValue() ?? null,
        }),
        "utf8",
      );
      return;
    }
    if (input.kind === "revise-pr") {
      const dir = (
        input.context.artifactDir?.getValue() ??
        this.env.STAGE_ARTIFACT_DIR ??
        ""
      ).trim();
      if (!dir) return;
      const targetPath = resolveRevisePrArtifactPaths(dir).contextPath;
      if (existsSync(targetPath)) return;
      const { pullRequest: pr, linkedIssue, config } = input.context;
      mkdirSync(dir, { recursive: true });
      writeFileSync(
        targetPath,
        stringifyWithVo({
          outcome: input.prepared.outcome.getValue(),
          repository: pr.repository.getValue(),
          prNumber: pr.pullRequestNumber.getValue(),
          prState: input.context.prState.getValue(),
          headRef: pr.headBranch.getValue(),
          baseRef: pr.baseBranch.getValue(),
          prTitle: pr.title.getValue(),
          prBody: pr.body.getValue(),
          prLabels: pr.labels.map((l) => l.getValue()),
          linkedIssue: linkedIssue
            ? {
                issueNumber: linkedIssue.issueNumber.getValue(),
                state: linkedIssue.state.getValue(),
                title: linkedIssue.title.getValue(),
                body: linkedIssue.body.getValue(),
                labels: linkedIssue.labels.map((l) => l.getValue()),
              }
            : null,
          linkedIssueComments: input.context.linkedIssueComments ?? [],
          config,
          reviews: input.context.reviews,
          inlineComments: input.context.inlineComments,
          targetReviewId: input.context.targetReviewId?.getValue() ?? null,
          commitAuthor: input.context.commitAuthor ?? null,
          runUrl: input.context.runUrl?.getValue() ?? null,
          iteration: input.prepared.iteration.getValue(),
          maxIterations: input.prepared.maxIterations.getValue(),
          feedbackMarkdown: input.prepared.feedbackMarkdown.getValue(),
          headSha: input.prepared.expectedRemote?.getValue() ?? null,
          escalationReason: input.prepared.escalationReason?.getValue() ?? null,
        }),
        "utf8",
      );
      return;
    }
    const dir = (
      input.context.artifactDir ??
      this.env.STAGE_ARTIFACT_DIR ??
      ""
    ).trim();
    if (!dir) return;
    const targetPath = resolvePromoteReleaseArtifactPaths(dir).contextPath;
    if (existsSync(targetPath)) return;
    const { pullRequest: pr, linkedIssue, config } = input.context;
    mkdirSync(dir, { recursive: true });
    writeFileSync(
      targetPath,
      stringifyWithVo({
        outcome: input.prepared.outcome.getValue(),
        repository: pr.repository.getValue(),
        prNumber: pr.pullRequestNumber.getValue(),
        prState: input.context.prState.getValue(),
        baseRef: pr.baseBranch.getValue(),
        headRef: pr.headBranch.getValue(),
        prTitle: pr.title.getValue(),
        prBody: pr.body.getValue(),
        prLabels: pr.labels.map((l) => l.getValue()),
        linkedIssue: linkedIssue
          ? {
              issueNumber: linkedIssue.issueNumber.getValue(),
              state: linkedIssue.state.getValue(),
              title: linkedIssue.title.getValue(),
              body: linkedIssue.body.getValue(),
              labels: linkedIssue.labels.map((l) => l.getValue()),
            }
          : null,
        config,
        defaultBranch: input.context.defaultBranch.getValue(),
        mergeable: input.context.mergeable ?? null,
        mergeableState: input.context.mergeableState ?? null,
        prMerged: input.context.prMerged ?? null,
        commitAuthor: input.context.commitAuthor ?? null,
        runUrl: input.context.runUrl ?? null,
        directMergeError: input.prepared.directMergeError.getValue(),
        rebaseClean: input.prepared.rebaseClean.getValue(),
        conflictedFiles: input.prepared.conflictedFiles.map((f) =>
          f.getValue(),
        ),
        baseSha: input.prepared.baseSha?.getValue() ?? null,
        headSha: input.prepared.expectedRemote?.getValue() ?? null,
        escalationReason: input.prepared.escalationReason?.getValue() ?? null,
      }),
      "utf8",
    );
  }
  async loadDeployAndDiscoverContext(): Promise<DeployAndDiscoverContextDto> {
    const repo = this.repo(),
      config = this.loadConfig(),
      ev = this.readEventPayload(),
      ai = config.aiLabel.getValue(),
      discoverOnly = this.env.STAGE_DISCOVER_ONLY === "true",
      releaseTargets: ReleaseTargetInputDto[] = [];
    if (!discoverOnly) {
      const relRaw = await this.issueApi.listByLabels(repo, {
        state: IssueStateFilterVo.Open,
        labels: [new LabelName(LABEL_STATUS_RELEASE), config.aiLabel],
        limit: new CountVo(RELEASE_ISSUES_QUERY_LIMIT),
      });
      let nums = relRaw.map((i) => i.issueNumber);
      if (nums.length === 0) {
        const prefix = config.issueKeyPrefix.getValue(),
          commitMsg =
            ev?.headCommitMessage?.getValue() ||
            this.shell.capture("git log -1 --pretty=%B"),
          m = commitMsg.match(
            prefix ? new RegExp(`\\b${prefix}-(\\d+)\\b`, "i") : /#(\d+)/,
          );
        if (m) {
          try {
            const cand = await this.fetchIssue(
              repo,
              new IssueNumber(Number(m[1])),
            );
            if (
              !cand.raw.isPullRequest?.getValue() &&
              this.riskLogic.hasLabel(cand.dto.labels, config.aiLabel)
            )
              nums = [cand.dto.issueNumber];
          } catch {
            /* ignore */
          }
        }
      }
      for (const issueNumber of nums) releaseTargets.push({ issueNumber });
    }
    let sshDeploy: DeployAndDiscoverContextDto["sshDeploy"] = null;
    if (
      this.env.DEPLOY_SSH_HOST &&
      this.env.DEPLOY_SSH_KEY &&
      this.env.DEPLOY_SSH_COMMAND
    ) {
      const knownHosts = this.env.DEPLOY_SSH_KNOWN_HOSTS?.trim();
      sshDeploy = {
        host: new TextVo(this.env.DEPLOY_SSH_HOST),
        user: new TextVo(this.env.DEPLOY_SSH_USER || "ubuntu"),
        privateKey: new TextVo(this.env.DEPLOY_SSH_KEY),
        knownHosts: knownHosts ? new TextVo(knownHosts) : undefined,
        command: new TextVo(this.env.DEPLOY_SSH_COMMAND),
      };
    }
    const [backlog, recent] = await Promise.all([
      this.issueApi.listByLabels(repo, {
        state: IssueStateFilterVo.Open,
        labels: [new LabelName(LABEL_STATUS_BACKLOG), config.aiLabel],
        limit: new CountVo(AI_BACKLOG_ISSUES_QUERY_LIMIT),
      }),
      this.issueApi.listByLabels(repo, {
        state: IssueStateFilterVo.All,
        limit: new CountVo(RECENT_ISSUES_DISCOVERY_LIMIT),
      }),
    ]);
    return {
      repository: repo,
      config,
      discoverOnly,
      releaseTargets,
      openAiBacklogCount: backlog.length,
      recentIssueTitles: recent
        .map((i) => i.title?.getValue() ?? "")
        .filter(Boolean),
      sshDeploy,
      runUrl: this.runUrl(repo),
      loadLatestIssue: async (n) => (await this.fetchIssue(repo, n)).dto,
      loadParentAdvanceContext: (n) =>
        this.buildParentAdvanceContext(repo, config, n, undefined, ev),
    };
  }
}
