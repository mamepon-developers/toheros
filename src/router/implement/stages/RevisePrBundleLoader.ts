import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { inject, injectable } from "inversify";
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
  parseFailedCheckRuns,
  parseRevisePrPrepared,
  resolveTargetReviewId,
  serializeRevisePrBundle,
} from "./RevisePrBundleSerializer.ts";

type Ctx = dto.RevisePrContextDto & RevisePrReloadableContext;
type Rec = Record<string, unknown>;
const str = (v: unknown, fb = ""): string => (typeof v === "string" ? v : fb),
  arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []),
  optCnt = (v: unknown): vo.CountVo | null =>
    typeof v === "number" && Number.isSafeInteger(v) && v >= 0
      ? new vo.CountVo(v)
      : null;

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
    @inject(DI_TYPES.ProcessEnv) private env: NodeJS.ProcessEnv = {},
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
      strArr = (v: unknown): string[] =>
        arr(v).filter((x): x is string => typeof x === "string"),
      linkedIssue =
        rl && typeof rl.issueNumber === "number"
          ? this.iss.toIssueDto(repo, {
              number: rl.issueNumber,
              title: str(rl.title),
              body: str(rl.body),
              state: str(rl.state, "open"),
              labels: strArr(rl.labels),
            })
          : null,
      linkedNum =
        linkedIssue?.issueNumber ??
        this.pm.extractLinkedIssueNumber(
          prBody,
          config.issueKeyPrefix.getValue(),
        ),
      context: Ctx = {
        pullRequest: {
          repository: repo,
          pullRequestNumber: prNum,
          linkedIssueNumber: linkedNum,
          headBranch: new vo.BranchName(String(raw.headRef ?? "")),
          baseBranch: new vo.BranchName(String(raw.baseRef ?? "main")),
          title: new vo.TextVo(str(raw.prTitle)),
          body: new vo.BodyVo(prBody),
          labels: strArr(raw.prLabels).map((l) => new vo.LabelName(l)),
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
        failedCheckRuns: parseFailedCheckRuns(raw.failedCheckRuns),
        isCiFailureTrigger: new vo.FlagVo(raw.isCiFailureTrigger === true),
        priorRevisionCount: optCnt(raw.priorRevisionCount) ?? new vo.CountVo(0),
        commitAuthor:
          vo.GitAuthorVo.fromPlain(raw.commitAuthor as never) ?? undefined,
        runUrl: new vo.TextVo(str(raw.runUrl) || this.cfg.runUrl(repo)),
        artifactDir: new vo.TextVo(artifactDir),
        reloadLatestState: this.ctx.createReloader(repo, prNum, linkedNum),
      };
    return { context, prepared: parseRevisePrPrepared(raw) };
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
    const job = (this.env.STAGE_THINK_JOB_RESULT ?? "").trim(),
      fail = (r: string) => ({
        context,
        prepared: dec.prepared,
        patch: null,
        thinkFailedReason: new vo.TextVo(r),
      });
    if (job && job !== "success")
      return fail(`Think job completed with status "${job}".`);
    const parsed = this.ar.read(pth.patchPath, pth.thinkResultPath);
    if (!parsed.ok) return fail(parsed.reason);
    const p = parsed.rawPatchRecord,
      tId = resolveTargetReviewId(context, (l, t) =>
        this.kanban.isBotLogin(l, t),
      ),
      replyIds =
        context.isCiFailureTrigger?.getValue() && !tId
          ? []
          : this.pm
              .selectRevisionReplyTargetComments(context.inlineComments, tId)
              .map((c) => c.id.getValue()),
      qErr = str(p.qualityGateErrorMessage);
    return {
      context: {
        ...context,
        revisionSummary: this.ar.parseRevisionSummaryOrNull(
          p.revisionSummary,
          replyIds,
        ),
        thinkResult: parsed.thinkResult,
        verifiedChecklistIndices: parsed.verifiedChecklistIndices,
        unmetRequiredIndices: parsed.unmetRequiredIndices,
        qualityGateErrorMessage: qErr ? new vo.TextVo(qErr) : null,
        agentErrorMessage: parsed.agentErrorMessage,
      },
      prepared: dec.prepared,
      patch: parsed.artifact,
    };
  }
  persistDirectApplyBundle(input: {
    readonly context: Ctx;
    readonly prepared: dto.RevisePrPrepareDto;
  }): void {
    const dir = str(
      input.context.artifactDir?.getValue() ?? this.env.STAGE_ARTIFACT_DIR,
    ).trim();
    if (!dir) return;
    const target = resolveRevisePrArtifactPaths(dir).contextPath;
    if (existsSync(target)) return;
    mkdirSync(dir, { recursive: true });
    const json = serializeRevisePrBundle(input.context, input.prepared);
    writeFileSync(target, json, "utf8");
  }
}
