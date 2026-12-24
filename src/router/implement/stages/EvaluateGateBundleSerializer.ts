import type {
  ClientIssueCommentDto,
  ClientPullRequestDto,
  IssueContextDto,
  ToherosConfigDto,
} from "../../../../core/entities/dto/index.ts";
import * as vo from "../../../../core/entities/vo/index.ts";
import type { EvaluateGateReloadableContext } from "../../../handler/interfaces/IEvaluateGateHandler.ts";
import type { IConfigLogic } from "../../../logic/interfaces/IConfigLogic.ts";
import type { IReleasePromotionLogic } from "../../../logic/interfaces/IReleasePromotionLogic.ts";
import type { IIssueContextResolver } from "../../interfaces/shared/IIssueContextResolver.ts";
import type { IThinkPatchArtifactReader } from "../../interfaces/shared/IThinkPatchArtifactReader.ts";

type Rec = Record<string, unknown>;
const str = (v: unknown, fb = ""): string => (typeof v === "string" ? v : fb);
const arr = (v: unknown): readonly unknown[] => (Array.isArray(v) ? v : []);

/** resolve-lock で取得した review-gate コンテキストを成果物 JSON へ直列化する。 */
export function serializeEvaluateGateBundle(input: {
  readonly repo: vo.RepositorySlug;
  readonly livePr: ClientPullRequestDto;
  readonly linkedIssue: IssueContextDto | null;
  readonly linkedIssueComments: readonly ClientIssueCommentDto[];
  readonly config: ToherosConfigDto;
  readonly defaultBranch: vo.BranchName;
  readonly runUrl: string;
}): string {
  const { repo, livePr, linkedIssue, linkedIssueComments, config } = input;
  return vo.stringifyWithVo({
    repository: repo.getValue(),
    prNumber: livePr.pullRequestNumber.getValue(),
    prState: livePr.state.getValue(),
    headSha: livePr.headSha?.getValue() ?? null,
    headRef: livePr.headBranch.getValue(),
    baseRef: livePr.baseBranch.getValue(),
    prTitle: livePr.title.getValue(),
    prBody: livePr.body.getValue(),
    prLabels: livePr.labels.map((l) => l.getValue()),
    prDraft: livePr.draft?.getValue() ?? false,
    linkedIssue: linkedIssue
      ? {
          issueNumber: linkedIssue.issueNumber.getValue(),
          state: linkedIssue.state.getValue(),
          title: linkedIssue.title.getValue(),
          body: linkedIssue.body.getValue(),
          labels: linkedIssue.labels.map((l) => l.getValue()),
        }
      : null,
    linkedIssueComments,
    config,
    defaultBranch: input.defaultBranch.getValue(),
    runUrl: input.runUrl,
  });
}

/** 成果物 JSON から review-gate コンテキストを復元する。 */
export function deserializeEvaluateGateBundle(
  raw: Rec,
  deps: {
    readonly fallbackRepo: vo.RepositorySlug;
    readonly fallbackRunUrl: (repo: vo.RepositorySlug) => string;
    readonly configLogic: IConfigLogic;
    readonly releasePromotionLogic: IReleasePromotionLogic;
    readonly issueResolver: IIssueContextResolver;
    readonly artifactReader: IThinkPatchArtifactReader;
  },
): EvaluateGateReloadableContext {
  const repo = new vo.RepositorySlug(
      str(raw.repository) || deps.fallbackRepo.getValue(),
    ),
    prNumber = new vo.PullRequestNumber(Number(raw.prNumber)),
    config = deps.configLogic.normalizeConfig((raw.config ?? {}) as Rec),
    defaultBranch = new vo.BranchName(str(raw.defaultBranch, "main")),
    prBody = str(raw.prBody),
    rl = raw.linkedIssue as Rec | null,
    linkedIssue =
      rl && typeof rl.issueNumber === "number"
        ? deps.issueResolver.toIssueDto(repo, {
            number: rl.issueNumber,
            title: str(rl.title),
            body: str(rl.body),
            state: str(rl.state, "open"),
            labels: arr(rl.labels).filter(
              (l): l is string => typeof l === "string",
            ),
          })
        : null,
    linkedNum =
      linkedIssue?.issueNumber ??
      deps.releasePromotionLogic.extractLinkedIssueNumber(
        prBody,
        config.issueKeyPrefix.getValue(),
      ),
    rawHeadSha = typeof raw.headSha === "string" ? raw.headSha : "",
    parsedHeadSha = rawHeadSha ? vo.CommitSha.of(rawHeadSha) : null,
    headSha = parsedHeadSha?.isValid() ? parsedHeadSha : null;
  return {
    pullRequest: {
      repository: repo,
      pullRequestNumber: prNumber,
      linkedIssueNumber: linkedNum,
      headBranch: new vo.BranchName(str(raw.headRef, "HEAD")),
      baseBranch: new vo.BranchName(str(raw.baseRef, "main")),
      title: new vo.TextVo(str(raw.prTitle)),
      body: new vo.BodyVo(prBody),
      labels: arr(raw.prLabels)
        .filter((l): l is string => typeof l === "string")
        .map((l) => new vo.LabelName(l)),
      headSha,
      ...(raw.prDraft === true ? { draft: new vo.FlagVo(true) } : {}),
    },
    linkedIssue,
    linkedIssueComments: arr(raw.linkedIssueComments).map((c) =>
      deps.artifactReader.rehydrateComment(c),
    ),
    config,
    defaultBranch,
    runUrl: new vo.TextVo(str(raw.runUrl) || deps.fallbackRunUrl(repo)),
    reloadLatestState: null,
  };
}
