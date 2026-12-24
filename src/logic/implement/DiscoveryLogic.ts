import { injectable } from "inversify";
import {
  DEFAULT_MAX_OPEN_AI_BACKLOG_ISSUES,
  DISCOVERED_FROM_KEY,
  DISCOVERED_FROM_LINE_PATTERN,
} from "../../../core/entities/constants/index.ts";
import type {
  AiLoopConfigDto,
  ChildDiscoveryAcceptanceDto,
  ParentDiscoveryQuotaDecisionDto,
  ReachedDiscoveryLimitDto,
  RepositoryHierarchyConfigDto,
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
  buildDiscoveredIssueBody(
    body: BodyVo | string,
    source: RepositorySlug,
  ): string {
    const text = typeof body === "string" ? body : body.getValue();
    return `${DISCOVERED_FROM_KEY}: ${source.getValue()}\n\n${text}`.trimEnd();
  }
  extractDiscoveredFrom(body?: BodyVo | string | null): RepositorySlug | null {
    const text = (
      typeof body === "string" ? body : (body?.getValue() ?? "")
    ).replace(/<!--[\s\S]*?(?:-->|$)/g, "");
    for (const [, slug] of text.matchAll(DISCOVERED_FROM_LINE_PATTERN)) {
      const repository = new RepositorySlug(slug ?? "");
      if (repository.isValid()) return repository;
    }
    return null;
  }
  countIssuesDiscoveredFrom(
    bodies: readonly (BodyVo | string | null | undefined)[],
    source: RepositorySlug,
  ): number {
    const target = source.getValue().toLowerCase();
    return bodies.filter(
      (body) =>
        this.extractDiscoveredFrom(body)?.getValue().toLowerCase() === target,
    ).length;
  }
  countDiscoveredIssues(
    bodies: readonly (BodyVo | string | null | undefined)[],
  ): number {
    return bodies.filter((body) => this.extractDiscoveredFrom(body) !== null)
      .length;
  }
  isDuplicateIssueTitle(
    title: TitleVo | TextVo | string,
    existingTitles: readonly (TitleVo | TextVo | string)[],
  ): boolean {
    const normalize = (value: TitleVo | TextVo | string): string =>
      (typeof value === "string" ? value : value.getValue())
        .trim()
        .replace(/\s+/g, " ")
        .toLowerCase();
    const target = normalize(title);
    return existingTitles.some((existing) => normalize(existing) === target);
  }
  evaluateChildDiscoveryAcceptance(
    parentConfig: Pick<AiLoopConfigDto, "loop" | "repositories"> | null,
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
    openAiBacklogCount = 0,
    discoverOnly,
    releasedCount,
    mergeTriggerMatched,
  }: Parameters<
    IDiscoveryLogic["evaluateDiscoveryQuota"]
  >[0]): DiscoveryQuotaDecisionDto {
    const enabled =
      loopConfig.enabled instanceof FlagVo
        ? loopConfig.enabled.getValue()
        : loopConfig.enabled;
    if (enabled === false)
      return { shouldDiscover: false, reason: "Discovery disabled." };
    const discoverOnPush =
      loopConfig.discoverOnPush instanceof FlagVo
        ? loopConfig.discoverOnPush.getValue()
        : loopConfig.discoverOnPush;
    if (discoverOnPush === false && discoverOnly !== true)
      return {
        shouldDiscover: false,
        reason: "Discovery on push disabled (loop.discoverOnPush: false).",
      };
    if (mergeTriggerMatched === false && discoverOnly !== true)
      return {
        shouldDiscover: false,
        reason: "Merged PR is outside the 3 loop discovery triggers.",
      };
    if (
      (discoverOnly !== undefined ||
        releasedCount !== undefined ||
        mergeTriggerMatched !== undefined) &&
      discoverOnly !== true &&
      mergeTriggerMatched !== true &&
      !(typeof releasedCount === "number" && releasedCount > 0)
    )
      return {
        shouldDiscover: false,
        reason:
          "No discovery trigger (not discoverOnly and no eligible merge trigger).",
      };
    const raw: unknown =
      loopConfig.maxOpenAiBacklogIssues instanceof CountVo
        ? loopConfig.maxOpenAiBacklogIssues.getValue()
        : loopConfig.maxOpenAiBacklogIssues;
    const max =
      typeof raw === "number" && Number.isSafeInteger(raw) && raw >= 0
        ? raw
        : DEFAULT_MAX_OPEN_AI_BACKLOG_ISSUES;
    return {
      shouldDiscover: openAiBacklogCount < max,
      reason: `${openAiBacklogCount}/${max}`,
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
    const unwrapNonNegInt = (v: unknown): number | null => {
      const raw = v instanceof CountVo ? v.getValue() : v;
      return typeof raw === "number" && Number.isSafeInteger(raw) && raw >= 0
        ? raw
        : null;
    };
    const childMax =
      unwrapNonNegInt(childMaxOpenIssues) ?? DEFAULT_MAX_OPEN_AI_BACKLOG_ISSUES;
    const parentPerChildMax = unwrapNonNegInt(
      parentDiscoveredFromChildren?.maxOpenPerChild,
    );
    const parentTotalMax = unwrapNonNegInt(
      parentDiscoveredFromChildren?.maxOpenTotal,
    );
    const perChild = unwrapNonNegInt(openPerChildCount) ?? 0;
    const total = unwrapNonNegInt(openTotalCount) ?? 0;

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
