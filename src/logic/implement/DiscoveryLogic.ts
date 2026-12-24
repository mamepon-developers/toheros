import { injectable } from "inversify";
import {
  DEFAULT_MAX_OPEN_AI_BACKLOG_ISSUES,
  DISCOVERED_FROM_KEY,
  DISCOVERED_FROM_LINE_PATTERN,
} from "../../../core/entities/constants/index.ts";
import type {
  ChildDiscoveryAcceptanceDto,
  ParentDiscoveryQuotaDecisionDto,
  ReachedDiscoveryLimitDto,
  RepositoryHierarchyConfigDto,
  ToherosConfigDto,
} from "../../../core/entities/dto/index.ts";
import {
  type BodyVo,
  ChildDiscoveryRejectionVo,
  CountVo,
  DiscoveryLimitKeyVo,
  FlagVo,
  RepositorySlug,
  type TextVo,
  type TitleVo,
} from "../../../core/entities/vo/index.ts";
import type {
  DiscoveryQuotaDecisionDto,
  IDiscoveryLogic,
} from "../interfaces/IDiscoveryLogic.ts";

@injectable()
export class DiscoveryLogic implements IDiscoveryLogic {
  buildDiscoveredIssueBody(body: BodyVo, source: RepositorySlug): string {
    return `${DISCOVERED_FROM_KEY}: ${source.getValue()}\n\n${body.getValue()}`.trimEnd();
  }
  extractDiscoveredFrom(body?: BodyVo | null): RepositorySlug | null {
    const text = (body?.getValue() ?? "").replace(/<!--[\s\S]*?(?:-->|$)/g, "");
    for (const [, slug] of text.matchAll(DISCOVERED_FROM_LINE_PATTERN)) {
      const repository = new RepositorySlug(slug ?? "");
      if (repository.isValid()) return repository;
    }
    return null;
  }
  countIssuesDiscoveredFrom(
    bodies: readonly (BodyVo | null | undefined)[],
    source: RepositorySlug,
  ): number {
    const target = source.getValue().toLowerCase();
    return bodies.filter(
      (body) =>
        this.extractDiscoveredFrom(body)?.getValue().toLowerCase() === target,
    ).length;
  }
  countDiscoveredIssues(
    bodies: readonly (BodyVo | null | undefined)[],
  ): number {
    return bodies.filter((body) => this.extractDiscoveredFrom(body) !== null)
      .length;
  }
  isDuplicateIssueTitle(
    title: TitleVo | TextVo,
    existingTitles: readonly (TitleVo | TextVo)[],
  ): boolean {
    const normalize = (value: TitleVo | TextVo): string =>
      value.getValue().trim().replace(/\s+/g, " ").toLowerCase();
    const target = normalize(title);
    return existingTitles.some((existing) => normalize(existing) === target);
  }
  evaluateChildDiscoveryAcceptance(
    parentConfig: Pick<ToherosConfigDto, "loop" | "repositories"> | null,
    child: RepositorySlug,
  ): ChildDiscoveryAcceptanceDto {
    const reject = (
      rejection: ChildDiscoveryRejectionVo,
    ): ChildDiscoveryAcceptanceDto => ({
      rejection,
      applyAiLabel: new FlagVo(false),
    });
    if (parentConfig === null)
      return reject(ChildDiscoveryRejectionVo.Unreadable);
    const target = child.getValue().toLowerCase();
    const registered = parentConfig.repositories?.children.some(
      ({ slug }) => slug.getValue().toLowerCase() === target,
    );
    if (!registered) return reject(ChildDiscoveryRejectionVo.Unregistered);
    return {
      rejection: null,
      applyAiLabel:
        parentConfig.loop.discoveredFromChildren?.aiLabel ?? new FlagVo(true),
    };
  }
  resolveDiscoveryTargetRepository(
    repositories: Pick<RepositoryHierarchyConfigDto, "parents"> | undefined,
    self: RepositorySlug,
  ): RepositorySlug {
    return repositories?.parents[0]?.slug ?? self;
  }
  evaluateDiscoveryQuota({
    loopConfig = {},
    openAiBacklogCount,
    discoverOnly,
    releasedCount,
    mergeTriggerMatched,
  }: Parameters<
    IDiscoveryLogic["evaluateDiscoveryQuota"]
  >[0]): DiscoveryQuotaDecisionDto {
    const enabled = loopConfig.enabled?.getValue();
    if (enabled === false)
      return { shouldDiscover: false, reason: "Discovery disabled." };
    const discoverOnPush = loopConfig.discoverOnPush?.getValue(),
      isDiscoverOnly = discoverOnly?.getValue(),
      isMergeMatched = mergeTriggerMatched?.getValue(),
      released = releasedCount?.getValue();
    if (discoverOnPush === false && isDiscoverOnly !== true)
      return {
        shouldDiscover: false,
        reason: "Discovery on push disabled (loop.discoverOnPush: false).",
      };
    if (isMergeMatched === false && isDiscoverOnly !== true)
      return {
        shouldDiscover: false,
        reason: "Merged PR is outside the 3 loop discovery triggers.",
      };
    if (
      (isDiscoverOnly !== undefined ||
        released !== undefined ||
        isMergeMatched !== undefined) &&
      isDiscoverOnly !== true &&
      isMergeMatched !== true &&
      !(released !== undefined && released > 0)
    )
      return {
        shouldDiscover: false,
        reason:
          "No discovery trigger (not discoverOnly and no eligible merge trigger).",
      };
    const maxVo = loopConfig.maxOpenAiBacklogIssues,
      max = maxVo?.isValid()
        ? maxVo.getValue()
        : DEFAULT_MAX_OPEN_AI_BACKLOG_ISSUES,
      backlogCount = openAiBacklogCount?.isValid()
        ? openAiBacklogCount.getValue()
        : 0;
    return {
      shouldDiscover: backlogCount < max,
      reason: `${backlogCount}/${max}`,
    };
  }
  evaluateParentDiscoveryQuota({
    childMaxOpenIssues,
    parentDiscoveredFromChildren,
    openPerChildCount,
    openTotalCount,
  }: Parameters<
    IDiscoveryLogic["evaluateParentDiscoveryQuota"]
  >[0]): ParentDiscoveryQuotaDecisionDto {
    const validCountOrNull = (vo?: CountVo | null): number | null =>
      vo?.isValid() ? vo.getValue() : null;
    const childMax =
      validCountOrNull(childMaxOpenIssues) ??
      DEFAULT_MAX_OPEN_AI_BACKLOG_ISSUES;
    const parentPerChildMax = validCountOrNull(
      parentDiscoveredFromChildren?.maxOpenPerChild,
    );
    const parentTotalMax = validCountOrNull(
      parentDiscoveredFromChildren?.maxOpenTotal,
    );
    const perChild = validCountOrNull(openPerChildCount) ?? 0;
    const total = validCountOrNull(openTotalCount) ?? 0;

    const reachedLimits: ReachedDiscoveryLimitDto[] = [];
    let remaining = Math.max(0, childMax - perChild);
    if (perChild >= childMax) {
      reachedLimits.push({
        name: DiscoveryLimitKeyVo.ChildMaxOpenAiBacklogIssues,
        limit: new CountVo(childMax),
        currentCount: new CountVo(perChild),
      });
    }
    if (parentPerChildMax !== null) {
      remaining = Math.min(
        remaining,
        Math.max(0, parentPerChildMax - perChild),
      );
      if (perChild >= parentPerChildMax) {
        reachedLimits.push({
          name: DiscoveryLimitKeyVo.ParentMaxOpenPerChild,
          limit: new CountVo(parentPerChildMax),
          currentCount: new CountVo(perChild),
        });
      }
    }
    if (parentTotalMax !== null) {
      remaining = Math.min(remaining, Math.max(0, parentTotalMax - total));
      if (total >= parentTotalMax) {
        reachedLimits.push({
          name: DiscoveryLimitKeyVo.ParentMaxOpenTotal,
          limit: new CountVo(parentTotalMax),
          currentCount: new CountVo(total),
        });
      }
    }
    return {
      canCreate: new FlagVo(reachedLimits.length === 0),
      remainingCount: new CountVo(remaining),
      reachedLimits,
    };
  }
}
