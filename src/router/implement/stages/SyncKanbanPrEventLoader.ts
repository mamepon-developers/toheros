import type {
  ClientEventPayloadDto,
  ToherosConfigDto,
} from "../../../../core/entities/dto/index.ts";
import {
  FlagVo,
  IssueNumber,
  type RepositorySlug,
} from "../../../../core/entities/vo/index.ts";
import type { SyncKanbanContextDto } from "../../../handler/interfaces/ISyncKanbanHandler.ts";
import type { IBranchLogic } from "../../../logic/interfaces/IBranchLogic.ts";
import type { IIssueContextResolver } from "../../interfaces/shared/IIssueContextResolver.ts";
import type { IParentProjectContextLoader } from "../../interfaces/shared/IParentProjectContextLoader.ts";
import type { IPrBundleLoader } from "../../interfaces/shared/IPrBundleLoader.ts";
import type { IRouterConfigSource } from "../../interfaces/shared/IRouterConfigSource.ts";
import { parseSyncParentMarkerTarget } from "../shared/SyncHierarchyHelper.ts";

export function buildSyncKanbanDispatchContext(input: {
  readonly repo: RepositorySlug;
  readonly config: ToherosConfigDto;
  readonly ev: ClientEventPayloadDto | null;
  readonly envIssueNumber?: string;
  readonly issueResolver: IIssueContextResolver;
}): SyncKanbanContextDto {
  const { repo, config, ev, envIssueNumber, issueResolver } = input,
    rawNum =
      ev?.dispatchParentIssueNumber?.getValue() ?? Number(envIssueNumber),
    parentIssueNumber = new IssueNumber(rawNum);
  if (!parentIssueNumber.isValid())
    throw new Error("parent_issue_number が不正です。");
  const dispatchRepository = ev?.dispatchParentRepository;
  if (
    dispatchRepository &&
    dispatchRepository.getValue().toLowerCase() !==
      repo.getValue().toLowerCase()
  )
    throw new Error("parent_repository は自リポジトリ以外を指定できません。");
  const parentRepository = dispatchRepository ?? repo;
  return {
    issue: issueResolver.toIssueDto(parentRepository, {
      number: parentIssueNumber.getValue(),
      labels: [],
    }),
    config,
    eventAction: "workflow_dispatch",
    loadDefaultBranch: null,
    checkLinkedPullRequestMerged: null,
    loadStaleWaitMergedIssues: null,
    loadLatestIssue: null,
    loadParentAdvanceContext: null,
    loadCrossRepoParentTarget: null,
    dispatchAdvanceParentTarget: {
      parentRepository,
      parentIssueNumber,
    },
  };
}

export interface SyncKanbanPrEventDeps {
  readonly repo: RepositorySlug;
  readonly config: ToherosConfigDto;
  readonly ev: ClientEventPayloadDto | null;
  readonly eventAction: string;
  readonly configSource: IRouterConfigSource;
  readonly issueResolver: IIssueContextResolver;
  readonly parentLoader: IParentProjectContextLoader;
  readonly prBundleLoader: IPrBundleLoader;
  readonly branchLogic?: IBranchLogic;
}

const isProjectIntegrationBranch = (
  head: string,
  config: ToherosConfigDto,
  branchLogic?: IBranchLogic,
): boolean => {
  if (config.branches.tag.extractVersion(head) !== null) return false;
  if (branchLogic) {
    return (
      branchLogic.extractIssueNumberFromBranch(head, [
        config.branches.projectBase.getValue(),
      ]) !== null
    );
  }
  const esc = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(
    `^${config.branches.projectBase.getValue().split("{{ISSUE_NUMBER}}").map(esc).join("\\d+")}$`,
  ).test(head);
};

/** `pull_request`（opened / edited）起動時の sync-kanban コンテキストを組み立てる。 */
export async function loadSyncKanbanPullRequestContext(
  deps: SyncKanbanPrEventDeps,
): Promise<SyncKanbanContextDto> {
  const {
      repo,
      config,
      ev,
      eventAction,
      configSource,
      issueResolver,
      parentLoader,
      prBundleLoader,
      branchLogic,
    } = deps,
    bundle = await prBundleLoader.resolvePrBundle(
      repo,
      ev,
      config.issueKeyPrefix,
      { includeLinkedComments: false },
    ),
    linked = bundle.linkedIssue;
  if (!linked) {
    return {
      issue: issueResolver.toIssueDto(repo, { number: 1, labels: [] }),
      config,
      eventAction: "pull_request.unlinked",
      loadDefaultBranch: null,
      pullRequestLink: null,
      checkLinkedPullRequestMerged: null,
      loadStaleWaitMergedIssues: null,
      loadLatestIssue: null,
      loadParentAdvanceContext: null,
      loadCrossRepoParentTarget: null,
    };
  }
  const num = linked.issueNumber,
    markerCross = parseSyncParentMarkerTarget(
      linked.body?.getValue() ?? "",
      repo,
    );
  let hasParent = markerCross !== null,
    diffRepo = markerCross !== null;
  try {
    const h = await parentLoader.fetchHierarchy(repo, num);
    hasParent = h.parent !== null || markerCross !== null;
    diffRepo = h.parent
      ? !h.parent.repository.equals(repo)
      : markerCross !== null;
  } catch {
    /* ignore */
  }
  const parentInDifferentRepository = new FlagVo(diffRepo),
    prNum = bundle.pr.pullRequestNumber,
    headStr = bundle.pr.headBranch.getValue(),
    htmlUrl = `https://github.com/${repo.getValue()}/pull/${prNum.getValue()}`;
  return {
    issue: { ...linked, parentInDifferentRepository },
    config,
    eventAction: `pull_request.${eventAction}`,
    hasParent,
    loadDefaultBranch: () => configSource.resolveDefaultBranch(repo, ev),
    pullRequestLink: {
      pullRequestNumber: prNum,
      htmlUrl,
      title: bundle.pr.title.getValue(),
      headBranch: bundle.pr.headBranch,
      isProjectIntegrationPr: isProjectIntegrationBranch(
        headStr,
        config,
        branchLogic,
      ),
    },
    checkLinkedPullRequestMerged: null,
    loadStaleWaitMergedIssues: null,
    loadLatestIssue: async () => {
      const latest = (await issueResolver.fetchIssue(repo, num)).dto;
      return hasParent ? { ...latest, parentInDifferentRepository } : latest;
    },
    loadParentAdvanceContext: hasParent
      ? () =>
          parentLoader.buildParentAdvanceContext(
            repo,
            config,
            num,
            undefined,
            ev,
          )
      : null,
    loadCrossRepoParentTarget: null,
  };
}
