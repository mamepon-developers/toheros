import { existsSync, readFileSync } from "node:fs";
import { inject, injectable } from "inversify";
import { DEFAULT_BASE_BRANCH } from "../../../core/entities/constants/index.ts";
import type {
  ClientEventIssueDto,
  ClientEventPayloadDto,
  ClientEventPullRequestDto,
  ClientEventReviewDto,
  ClientEventWorkflowRunDto,
  ClientRunContextDto,
} from "../../../core/entities/dto/index.ts";
import type { IGitHubHttpClient } from "../../../core/entities/utility/index.ts";
import {
  AuthorAssociationVo,
  BodyVo,
  BranchName,
  ClientActorVo,
  CommitSha,
  CountVo,
  EventActionVo,
  FlagVo,
  IssueNumber,
  ItemStateVo,
  LabelName,
  type Nullable,
  PullRequestMergeableStateVo,
  PullRequestNumber,
  PullRequestReviewStateVo,
  RepositorySlug,
  TextVo,
} from "../../../core/entities/vo/index.ts";
import { DI_TYPES } from "../../DITypes.ts";
import type { IClientRunContext } from "../interfaces/IClientRunContext.ts";

type PlainRecord = Record<string, unknown>;

const isRecord = (v: unknown): v is PlainRecord =>
  typeof v === "object" && v !== null && !Array.isArray(v);

const toNullableText = (v: unknown): Nullable<TextVo> =>
  typeof v === "string" ? new TextVo(v) : null;

const toNullableBody = (v: unknown): Nullable<BodyVo> =>
  typeof v === "string" ? new BodyVo(v) : null;

const toNullableCount = (v: unknown): Nullable<CountVo> => {
  if (typeof v !== "number" || !Number.isSafeInteger(v) || v < 0) return null;
  return new CountVo(v);
};

const toNullableBranch = (v: unknown): Nullable<BranchName> => {
  if (typeof v !== "string") return null;
  const trimmed = v.trim();
  if (!trimmed) return null;
  const vo = new BranchName(trimmed);
  return vo.isValid() ? vo : null;
};

const toNullableLabel = (v: unknown): Nullable<LabelName> => {
  const raw =
    typeof v === "string"
      ? v
      : isRecord(v) && typeof v.name === "string"
        ? v.name
        : "";
  const trimmed = raw.trim();
  return trimmed ? new LabelName(trimmed) : null;
};

const toLabelList = (v: unknown): LabelName[] => {
  if (!Array.isArray(v)) return [];
  const out: LabelName[] = [];
  for (const item of v) {
    const label = toNullableLabel(item);
    if (label) out.push(label);
  }
  return out;
};

const toNullableActor = (v: unknown): Nullable<ClientActorVo> =>
  isRecord(v)
    ? ClientActorVo.fromPlain({
        login: typeof v.login === "string" ? v.login : null,
        type: typeof v.type === "string" ? v.type : null,
      })
    : null;

const toNullableCommitSha = (v: unknown): Nullable<CommitSha> => {
  if (typeof v !== "string") return null;
  const sha = CommitSha.of(v.trim());
  return sha.isValid() ? sha : null;
};

const parseEventIssue = (raw: unknown): Nullable<ClientEventIssueDto> => {
  if (!isRecord(raw) || typeof raw.number !== "number") return null;
  const issueNumber = new IssueNumber(raw.number);
  if (!issueNumber.isValid()) return null;
  return {
    issueNumber,
    id: toNullableCount(raw.id),
    nodeId: toNullableText(raw.node_id),
    title: toNullableText(raw.title),
    body: toNullableBody(raw.body),
    state:
      typeof raw.state === "string" && raw.state.trim()
        ? ItemStateVo.from(raw.state)
        : null,
    isPullRequest: new FlagVo(Boolean(raw.pull_request)),
    hasParent:
      raw.parent_issue_url === undefined
        ? null
        : new FlagVo(Boolean(raw.parent_issue_url)),
    subIssueCount: isRecord(raw.sub_issues_summary)
      ? toNullableCount(raw.sub_issues_summary.total)
      : null,
    authorAssociation: AuthorAssociationVo.fromNullable(raw.author_association),
    user: toNullableActor(raw.user),
    labels: toLabelList(raw.labels),
  };
};

const parseEventPullRequest = (
  raw: unknown,
): Nullable<ClientEventPullRequestDto> => {
  if (!isRecord(raw) || typeof raw.number !== "number") return null;
  const pullRequestNumber = new PullRequestNumber(raw.number);
  if (!pullRequestNumber.isValid()) return null;
  return {
    pullRequestNumber,
    state:
      typeof raw.state === "string" && raw.state.trim()
        ? ItemStateVo.from(raw.state)
        : null,
    title: toNullableText(raw.title),
    body: toNullableBody(raw.body),
    mergeable:
      typeof raw.mergeable === "boolean" ? new FlagVo(raw.mergeable) : null,
    mergeableState: PullRequestMergeableStateVo.fromNullable(
      raw.mergeable_state,
    ),
    headBranch: isRecord(raw.head) ? toNullableBranch(raw.head.ref) : null,
    headSha: isRecord(raw.head) ? toNullableCommitSha(raw.head.sha) : null,
    baseBranch: isRecord(raw.base) ? toNullableBranch(raw.base.ref) : null,
    labels: toLabelList(raw.labels),
    merged: typeof raw.merged === "boolean" ? new FlagVo(raw.merged) : null,
    draft: typeof raw.draft === "boolean" ? new FlagVo(raw.draft) : null,
  };
};

const toNullableRepoSlug = (v: unknown): Nullable<RepositorySlug> => {
  if (typeof v !== "string") return null;
  const trimmed = v.trim();
  if (!trimmed) return null;
  const slug = new RepositorySlug(trimmed);
  return slug.isValid() ? slug : null;
};

const parseEventWorkflowRun = (
  raw: unknown,
  rawRepo: unknown,
  fallbackRepoSlug?: string,
): Nullable<ClientEventWorkflowRunDto> => {
  if (!isRecord(raw)) return null;
  const headRepo = isRecord(raw.head_repository) ? raw.head_repository : null,
    wrRepo = isRecord(raw.repository) ? raw.repository : null,
    evRepo = isRecord(rawRepo) ? rawRepo : null,
    baseFullName = (
      (typeof evRepo?.full_name === "string" && evRepo.full_name) ||
      (typeof wrRepo?.full_name === "string" && wrRepo.full_name) ||
      fallbackRepoSlug ||
      ""
    ).trim(),
    headFullName =
      typeof headRepo?.full_name === "string" ? headRepo.full_name.trim() : "",
    baseId =
      typeof evRepo?.id === "number"
        ? evRepo.id
        : typeof wrRepo?.id === "number"
          ? wrRepo.id
          : null,
    headId = typeof headRepo?.id === "number" ? headRepo.id : null,
    rawPrs = Array.isArray(raw.pull_requests) ? raw.pull_requests : [],
    pullRequestNumbers: PullRequestNumber[] = [];
  let prCrossRepo = false;
  for (const item of rawPrs) {
    if (!isRecord(item)) continue;
    const headPrRepo =
        isRecord(item.head) && isRecord(item.head.repo) ? item.head.repo : null,
      basePrRepo =
        isRecord(item.base) && isRecord(item.base.repo) ? item.base.repo : null;
    if (
      headPrRepo &&
      basePrRepo &&
      typeof headPrRepo.id === "number" &&
      typeof basePrRepo.id === "number" &&
      headPrRepo.id !== basePrRepo.id
    ) {
      prCrossRepo = true;
      continue;
    }
    if (typeof item.number === "number") {
      const prNum = new PullRequestNumber(item.number);
      if (prNum.isValid()) pullRequestNumbers.push(prNum);
    }
  }
  const isFork =
    headRepo === null ||
    headRepo.fork === true ||
    prCrossRepo ||
    (headId !== null && baseId !== null && headId !== baseId) ||
    (Boolean(headFullName) &&
      Boolean(baseFullName) &&
      headFullName.toLowerCase() !== baseFullName.toLowerCase());
  const referencedWorkflowPaths: TextVo[] = [];
  if (Array.isArray(raw.referenced_workflows)) {
    for (const rw of raw.referenced_workflows) {
      if (isRecord(rw) && typeof rw.path === "string" && rw.path.trim()) {
        referencedWorkflowPaths.push(new TextVo(rw.path.trim()));
      }
    }
  }
  return {
    id: toNullableCount(raw.id),
    name: toNullableText(raw.name),
    path: toNullableText(raw.path),
    referencedWorkflowPaths,
    event: toNullableText(raw.event),
    conclusion: toNullableText(raw.conclusion),
    headBranch: toNullableBranch(raw.head_branch),
    headSha: toNullableCommitSha(raw.head_sha),
    headRepositoryFullName: toNullableRepoSlug(headFullName),
    isFork: new FlagVo(isFork),
    actor: toNullableActor(raw.actor),
    pullRequestNumbers,
  };
};

const parseEventReview = (raw: unknown): Nullable<ClientEventReviewDto> =>
  isRecord(raw)
    ? {
        id: toNullableCount(raw.id),
        state: PullRequestReviewStateVo.fromNullable(raw.state),
        authorAssociation: AuthorAssociationVo.fromNullable(
          raw.author_association,
        ),
        user: toNullableActor(raw.user),
        commitId: toNullableCommitSha(raw.commit_id),
      }
    : null;

@injectable()
export class GitHubActionsRunContext implements IClientRunContext {
  constructor(
    @inject(DI_TYPES.ProcessEnv)
    private readonly env: NodeJS.ProcessEnv,
    @inject(DI_TYPES.GitHubHttpClient)
    private readonly http: IGitHubHttpClient,
  ) {}

  readEventPayload(): Nullable<ClientEventPayloadDto> {
    const p = (this.env.GITHUB_EVENT_PATH ?? "").trim();
    if (!p || !existsSync(p)) return null;
    try {
      const parsed: unknown = JSON.parse(readFileSync(p, "utf8"));
      if (!isRecord(parsed)) return null;
      const rawInputs = isRecord(parsed.inputs) ? parsed.inputs : null,
        rawParentNum = Number(rawInputs?.parent_issue_number),
        dispatchParentIssueNumber =
          Number.isSafeInteger(rawParentNum) && rawParentNum > 0
            ? new IssueNumber(rawParentNum)
            : null,
        dispatchParentRepository = toNullableRepoSlug(
          rawInputs?.parent_repository,
        );
      return {
        action: EventActionVo.fromNullable(parsed.action),
        label: toNullableLabel(parsed.label),
        sender: toNullableActor(parsed.sender),
        issue: parseEventIssue(parsed.issue),
        pullRequest: parseEventPullRequest(parsed.pull_request),
        defaultBranch: isRecord(parsed.repository)
          ? toNullableBranch(parsed.repository.default_branch)
          : null,
        headCommitMessage: isRecord(parsed.head_commit)
          ? toNullableText(parsed.head_commit.message)
          : null,
        review: parseEventReview(parsed.review),
        workflowRun: parseEventWorkflowRun(
          parsed.workflow_run,
          parsed.repository,
          this.env.GITHUB_REPOSITORY,
        ),
        dispatchParentIssueNumber,
        dispatchParentRepository,
      };
    } catch {
      return null;
    }
  }

  repository(): RepositorySlug {
    return new RepositorySlug(this.env.GITHUB_REPOSITORY ?? "");
  }

  runUrl(repository: RepositorySlug = this.repository()): TextVo {
    return new TextVo(
      `${this.env.GITHUB_SERVER_URL || "https://github.com"}/${repository.getValue()}/actions/runs/${this.env.GITHUB_RUN_ID || ""}`,
    );
  }

  outputFilePath(): Nullable<TextVo> {
    const p = (this.env.GITHUB_OUTPUT ?? "").trim();
    return p ? new TextVo(p) : null;
  }

  stepSummaryFilePath(): Nullable<TextVo> {
    const p = (this.env.GITHUB_STEP_SUMMARY ?? "").trim();
    return p ? new TextVo(p) : null;
  }

  toDto(): ClientRunContextDto {
    const repository = this.repository();
    return {
      repository,
      runUrl: this.runUrl(repository),
      outputFilePath: this.outputFilePath(),
      eventPayload: this.readEventPayload(),
    };
  }

  async resolveDefaultBranch(
    repository: RepositorySlug,
    eventPayload?: Nullable<ClientEventPayloadDto>,
  ): Promise<BranchName> {
    const ev =
      eventPayload === undefined ? this.readEventPayload() : eventPayload;
    if (ev?.defaultBranch?.isValid()) return ev.defaultBranch;
    return new BranchName(
      (
        await this.http.rest<{ default_branch?: string }>(
          `/repos/${repository.getValue()}`,
        )
      ).default_branch || DEFAULT_BASE_BRANCH,
    );
  }
}
