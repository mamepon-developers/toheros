import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { inject, injectable, optional } from "inversify";
import type * as dto from "../../../../core/entities/dto/index.ts";
import { resolveRevisePrArtifactPaths } from "../../../../core/entities/utility/index.ts";
import * as vo from "../../../../core/entities/vo/index.ts";
import { DI_TYPES } from "../../../DITypes.ts";
import type { RevisePrReloadableContext } from "../../../handler/interfaces/IRevisePrHandler.ts";
import type { IConfigLogic } from "../../../logic/interfaces/IConfigLogic.ts";
import type { IKanbanLogic } from "../../../logic/interfaces/IKanbanLogic.ts";
import type { IPrMergeLogic } from "../../../logic/interfaces/IPrMergeLogic.ts";
import type { IRevisePrContextLoader } from "../../interfaces/IRevisePrContextLoader.ts";
import type { IStageBundleLoader } from "../../interfaces/IStageBundleLoader.ts";
import type { IIssueContextResolver } from "../../interfaces/shared/IIssueContextResolver.ts";
import type { IRouterConfigSource } from "../../interfaces/shared/IRouterConfigSource.ts";
import type { IThinkPatchArtifactReader } from "../../interfaces/shared/IThinkPatchArtifactReader.ts";
import { resolveRevisePrApplyDecision } from "./DecisionArtifactHelper.ts";
import {
  parseRevisePrPrepared,
  resolveTargetReviewId,
  serializeRevisePrBundle,
} from "./RevisePrBundleSerializer.ts";

type Ctx = dto.RevisePrContextDto & RevisePrReloadableContext;
type Rec = Record<string, unknown>;
const str = (v: unknown, fb = ""): string => (typeof v === "string" ? v : fb);
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

/** revise-pr の Think / Apply 入力の読み込みと直行 Apply バンドルの永続化。 */
@injectable()
export class RevisePrBundleLoader
  implements
    IStageBundleLoader<
      Ctx,
      dto.RevisePrThinkStageInputDto,
      dto.RevisePrApplyStageInputDto,
      dto.RevisePrPrepareDto
    >
{
  constructor(
    @inject(DI_TYPES.RevisePrContextLoader)
    private readonly ctx: IRevisePrContextLoader,
    @inject(DI_TYPES.ConfigLogic) private readonly configLogic: IConfigLogic,
    @inject(DI_TYPES.KanbanLogic) private readonly kanban: IKanbanLogic,
    @inject(DI_TYPES.PrMergeLogic) private readonly pm: IPrMergeLogic,
    @inject(DI_TYPES.RouterConfigSource) private cfg: IRouterConfigSource,
    @inject(DI_TYPES.IssueContextResolver) private iss: IIssueContextResolver,
    @inject(DI_TYPES.ThinkPatchArtifactReader)
    private readonly ar: IThinkPatchArtifactReader,
    @inject(DI_TYPES.ProcessEnv)
    @optional()
    private env: NodeJS.ProcessEnv = {},
  ) {}
  load(): Promise<Ctx> {
    return this.ctx.load();
  }
  private dir(stage: string): string {
    const dir = (this.env.STAGE_ARTIFACT_DIR ?? "").trim();
    if (!dir) throw new Error(`STAGE_ARTIFACT_DIR is required for ${stage}.`);
    return dir;
  }
  private readBundle(artifactDir: string): dto.RevisePrThinkStageInputDto {
    const { contextPath } = resolveRevisePrArtifactPaths(artifactDir);
    if (!existsSync(contextPath))
      throw new Error(`Missing revise-pr context artifact: ${contextPath}`);
    const raw = JSON.parse(readFileSync(contextPath, "utf8")) as Rec,
      repo = new vo.RepositorySlug(
        String(raw.repository || this.cfg.repo().getValue()),
      ),
      prNum = new vo.PullRequestNumber(Number(raw.prNumber)),
      config = this.configLogic.normalizeConfig((raw.config ?? {}) as Rec),
      prBody = str(raw.prBody),
      rl = raw.linkedIssue as Rec | null,
      linkedIssue =
        rl && typeof rl.issueNumber === "number"
          ? this.iss.toIssueDto(repo, {
              number: rl.issueNumber,
              title: str(rl.title),
              body: str(rl.body),
              state: str(rl.state, "open"),
              labels: Array.isArray(rl.labels) ? (rl.labels as string[]) : [],
            })
          : null,
      linkedNum =
        linkedIssue?.issueNumber ??
        this.pm.extractLinkedIssueNumber(
          prBody,
          config.issueKeyPrefix.getValue(),
        ),
      optCnt = (v: unknown) =>
        typeof v === "number" && Number.isSafeInteger(v) && v >= 0
          ? new vo.CountVo(v)
          : null,
      prLabels = arr(raw.prLabels)
        .filter((l): l is string => typeof l === "string")
        .map((l) => new vo.LabelName(l)),
      context: Ctx = {
        pullRequest: {
          repository: repo,
          pullRequestNumber: prNum,
          linkedIssueNumber: linkedNum,
          headBranch: new vo.BranchName(String(raw.headRef ?? "")),
          baseBranch: new vo.BranchName(String(raw.baseRef ?? "main")),
          title: new vo.TextVo(str(raw.prTitle)),
          body: new vo.BodyVo(prBody),
          labels: prLabels,
        },
        prState: vo.ItemStateVo.from(str(raw.prState, "open")),
        linkedIssue,
        linkedIssueComments: arr(raw.linkedIssueComments).map((c) =>
          this.ar.rehydrateComment(c),
        ),
        config,
        reviews: arr(raw.reviews).map((r) => this.ar.rehydrateReview(r)),
        inlineComments: arr(raw.inlineComments).map((c) =>
          this.ar.rehydrateReviewComment(c),
        ),
        targetReviewId: optCnt(raw.targetReviewId),
        commitAuthor:
          vo.GitAuthorVo.fromPlain(raw.commitAuthor as never) ?? undefined,
        runUrl: new vo.TextVo(str(raw.runUrl) || this.cfg.runUrl(repo)),
        artifactDir: new vo.TextVo(artifactDir),
        reloadLatestState: this.ctx.createReloader(repo, prNum, linkedNum),
      },
      prepared = parseRevisePrPrepared(raw);
    return { context, prepared };
  }
  async loadThinkInput(): Promise<dto.RevisePrThinkStageInputDto> {
    return this.readBundle(this.dir("revise-pr-think"));
  }
  async loadApplyInput(): Promise<dto.RevisePrApplyStageInputDto> {
    const dir = this.dir("revise-pr-apply"),
      { context, prepared } = this.readBundle(dir);
    if (prepared.outcome.equals(vo.RevisePrPrepareOutcomeVo.EscalatedWait))
      return { context, prepared, patch: null };
    const pth = resolveRevisePrArtifactPaths(dir),
      dec = resolveRevisePrApplyDecision(
        context,
        prepared,
        pth.decisionResultPath,
        this.env,
      );
    if (dec.earlyExit) return dec.earlyExit;
    const nextPrepared = dec.prepared;
    const job = (this.env.STAGE_THINK_JOB_RESULT ?? "").trim(),
      fail = (r: string) => ({
        context,
        prepared: nextPrepared,
        patch: null,
        thinkFailedReason: new vo.TextVo(r),
      });
    if (job && job !== "success")
      return fail(`Think job completed with status "${job}".`);
    const parsed = this.ar.read(pth.patchPath, pth.thinkResultPath);
    if (!parsed.ok) return fail(parsed.reason);
    const p = parsed.rawPatchRecord,
      targetId = resolveTargetReviewId(context, (l, t) =>
        this.kanban.isBotLogin(l, t),
      ),
      allowedReplyIds = this.pm
        .selectRevisionReplyTargetComments(context.inlineComments, targetId)
        .map((c) => c.id.getValue()),
      revisionSummary = this.ar.parseRevisionSummaryOrNull(
        p.revisionSummary,
        allowedReplyIds,
      ),
      qualityGateErrorMessage =
        typeof p.qualityGateErrorMessage === "string" &&
        p.qualityGateErrorMessage
          ? new vo.TextVo(p.qualityGateErrorMessage)
          : null;
    return {
      context: {
        ...context,
        revisionSummary,
        thinkResult: parsed.thinkResult,
        qualityGateErrorMessage,
      },
      prepared: nextPrepared,
      patch: parsed.artifact,
    };
  }
  persistDirectApplyBundle(input: {
    readonly context: Ctx;
    readonly prepared: dto.RevisePrPrepareDto;
  }): void {
    const { context: c, prepared: p } = input,
      dir = (
        c.artifactDir?.getValue() ??
        this.env.STAGE_ARTIFACT_DIR ??
        ""
      ).trim();
    if (!dir) return;
    const target = resolveRevisePrArtifactPaths(dir).contextPath;
    if (existsSync(target)) return;
    mkdirSync(dir, { recursive: true });
    writeFileSync(target, serializeRevisePrBundle(c, p), "utf8");
  }
}
