import { inject, injectable } from "inversify";
import {
  LABEL_PREFIX_VERSION,
  PROJECT_DECOMPOSED_MARKER,
  PROJECT_SYNCED_MARKER,
} from "../../../core/entities/constants/index.ts";
import type { SyncParentAssessmentDto } from "../../../core/entities/dto/index.ts";
import {
  BodyVo,
  IssueEventTypeVo,
  RepositorySlug,
  RiskImpact,
  RiskSeverity,
  TextVo,
  TitleVo,
  VERSION_BUMP_VALUES,
  VersionBumpVo,
} from "../../../core/entities/vo/index.ts";
import { DI_TYPES } from "../../DITypes.ts";
import type {
  IDecompositionLogic,
  ProjectDecompositionEligibilityDto,
} from "../interfaces/IDecompositionLogic.ts";
import type { IKanbanLogic } from "../interfaces/IKanbanLogic.ts";
import type { IRiskLogic } from "../interfaces/IRiskLogic.ts";
import type {
  ExistingSyncedIssue,
  ISyncLogic,
  ParentProjectCompletionDecisionDto,
  PlannedSyncTarget,
  SyncTargetPlan,
} from "../interfaces/ISyncLogic.ts";
import { parseRiskTable } from "./SyncParentAssessmentParsing.ts";

const BUMP_RANK: Readonly<Record<"patch" | "minor" | "major", number>> = {
  patch: 0,
  minor: 1,
  major: 2,
};
const maxBump = (a: VersionBumpVo, b: VersionBumpVo): VersionBumpVo =>
  BUMP_RANK[b.getValue()] > BUMP_RANK[a.getValue()] ? b : a;
const SYNC_CHILD_MARKER_RE =
  /<!--\s*ai-sync-child:\s*([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)#(\d+)\s*-->/gi;
const SYNC_LINE_REF_RE =
  /(?:^|\s)([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)#(\d+)(?:\s+([^\r\n<]*))?/gm;

@injectable()
export class SyncLogic implements ISyncLogic {
  constructor(
    @inject(DI_TYPES.KanbanLogic) private readonly kanbanLogic: IKanbanLogic,
    @inject(DI_TYPES.RiskLogic) private readonly riskLogic: IRiskLogic,
    @inject(DI_TYPES.DecompositionLogic)
    private readonly decompositionLogic: IDecompositionLogic,
  ) {}
  evaluateSyncEligibility({
    issueState,
    currentLabels,
    issueEvents = [],
    triggerLabel = "",
    hasParent = false,
    parentInDifferentRepository = false,
  }: Parameters<
    ISyncLogic["evaluateSyncEligibility"]
  >[0]): ProjectDecompositionEligibilityDto {
    if (
      String(issueState ?? "")
        .trim()
        .toLowerCase() !== "open"
    )
      return {
        eligible: false,
        skipWithoutEscalation: true,
        reason: "Issue is not open.",
      };
    if (
      this.decompositionLogic.resolveDecompositionMode({
        currentLabels,
        issueEvents,
        triggerLabel,
      }) !== "sync"
    )
      return {
        eligible: false,
        skipWithoutEscalation: true,
        reason: "Latest Kanban status is not Sync.",
      };
    if (hasParent && !parentInDifferentRepository)
      return {
        eligible: false,
        skipWithoutEscalation: true,
        reason: "Child sub-issue cannot be synced as a parent Project.",
      };
    return {
      eligible: true,
      skipWithoutEscalation: false,
      reason: "Eligible for sync.",
    };
  }
  normalizeSyncChildRepositories(
    parentRepository: string,
    children: readonly string[] = [],
  ): readonly string[] {
    const parent = parentRepository.trim().toLowerCase(),
      seen = new Set<string>(),
      out: string[] = [];
    for (const raw of children) {
      const slugStr = String(raw ?? "")
        .trim()
        .toLowerCase();
      if (!slugStr || slugStr === parent || seen.has(slugStr)) continue;
      if (!new RepositorySlug(slugStr).isValid()) continue;
      seen.add(slugStr);
      out.push(slugStr);
    }
    return out;
  }
  extractExistingSyncedIssues({
    parentRepository,
    parentBody,
    existingSubIssues = [],
    configuredChildren,
  }: Parameters<
    ISyncLogic["extractExistingSyncedIssues"]
  >[0]): readonly ExistingSyncedIssue[] {
    const allowed = new Set(
        this.normalizeSyncChildRepositories(
          parentRepository,
          configuredChildren,
        ),
      ),
      found = new Map<string, ExistingSyncedIssue>();
    for (const sub of existingSubIssues) {
      const rawRepo =
          sub.repository instanceof RepositorySlug
            ? sub.repository.getValue()
            : String(sub.repository ?? ""),
        repoSlug = rawRepo.trim().toLowerCase(),
        num =
          typeof sub.issueNumber === "number"
            ? sub.issueNumber
            : sub.issueNumber.getValue(),
        title =
          sub.title instanceof TextVo
            ? sub.title.getValue().trim()
            : String(sub.title ?? "").trim();
      if (repoSlug && allowed.has(repoSlug) && num > 0 && !found.has(repoSlug))
        found.set(repoSlug, { repository: repoSlug, issueNumber: num, title });
    }
    const bodyStr = String(parentBody ?? "");
    for (const m of bodyStr.matchAll(SYNC_CHILD_MARKER_RE)) {
      const repoSlug = (m[1] ?? "").trim().toLowerCase(),
        num = Number(m[2] ?? 0);
      if (allowed.has(repoSlug) && num > 0 && !found.has(repoSlug))
        found.set(repoSlug, {
          repository: repoSlug,
          issueNumber: num,
          title: "",
        });
    }
    const syncIdx = bodyStr.indexOf(PROJECT_SYNCED_MARKER);
    if (syncIdx >= 0) {
      const section = bodyStr.slice(syncIdx);
      for (const m of section.matchAll(SYNC_LINE_REF_RE)) {
        const repoSlug = (m[1] ?? "").trim().toLowerCase(),
          num = Number(m[2] ?? 0),
          title = (m[3] ?? "").trim();
        if (!allowed.has(repoSlug) || num <= 0) continue;
        const prev = found.get(repoSlug);
        if (!prev) {
          found.set(repoSlug, {
            repository: repoSlug,
            issueNumber: num,
            title,
          });
        } else if (!prev.title && title) {
          found.set(repoSlug, { ...prev, title });
        }
      }
    }
    return [...found.values()];
  }
  planSyncTargetIssues({
    rawTargets,
    parentRepository,
    configuredChildren,
    alreadySyncedRepositories = [],
  }: Parameters<ISyncLogic["planSyncTargetIssues"]>[0]): SyncTargetPlan {
    const allowedList = this.normalizeSyncChildRepositories(
        parentRepository,
        configuredChildren,
      ),
      allowed = new Set(allowedList),
      existingSet = new Set(
        [...alreadySyncedRepositories].map((r) => r.trim().toLowerCase()),
      ),
      mergedByRepo = new Map<
        string,
        {
          title: string;
          impact: ReturnType<IRiskLogic["normalizeImpact"]>;
          severity: ReturnType<IRiskLogic["normalizeSeverity"]>;
          versionBump: VersionBumpVo;
          overviews: string[];
          criteria: string[];
        }
      >(),
      ignoredUnregistered: string[] = [],
      ignoredSeen = new Set<string>();
    for (const raw of rawTargets) {
      const title = String(raw.title ?? "").trim(),
        requested = String(raw.target_repository ?? "")
          .trim()
          .toLowerCase();
      if (!title) continue;
      if (!requested || !allowed.has(requested)) {
        if (requested && !ignoredSeen.has(requested)) {
          ignoredSeen.add(requested);
          ignoredUnregistered.push(requested);
        }
        continue;
      }
      const impact = this.riskLogic.normalizeImpact(raw.impact, "Low"),
        severity = this.riskLogic.normalizeSeverity(raw.severity, "Low"),
        bump = VersionBumpVo.fromValue(raw.version_bump ?? undefined),
        ov = String(raw.overview ?? "").trim(),
        ac = String(raw.acceptance_criteria ?? "").trim(),
        cur = mergedByRepo.get(requested);
      if (!cur) {
        mergedByRepo.set(requested, {
          title,
          impact,
          severity,
          versionBump: bump,
          overviews: ov ? [ov] : [],
          criteria: ac ? [ac] : [],
        });
      } else {
        cur.impact = this.riskLogic.maxImpact(cur.impact, impact);
        cur.severity = this.riskLogic.maxSeverity(cur.severity, severity);
        cur.versionBump = maxBump(cur.versionBump, bump);
        if (ov && !cur.overviews.includes(ov)) cur.overviews.push(ov);
        if (ac && !cur.criteria.includes(ac)) cur.criteria.push(ac);
      }
    }
    const toCreate: PlannedSyncTarget[] = [],
      skippedExisting: string[] = [];
    for (const [repoSlug, item] of mergedByRepo) {
      if (existingSet.has(repoSlug)) {
        skippedExisting.push(repoSlug);
        continue;
      }
      toCreate.push({
        targetRepository: new RepositorySlug(repoSlug),
        title: new TitleVo(item.title),
        impact: item.impact,
        severity: item.severity,
        versionBump: item.versionBump,
        overview: item.overviews.join("\n\n") || item.title,
        acceptanceCriteria: item.criteria.join("\n"),
      });
    }
    return {
      toCreate,
      skippedExistingRepositories: skippedExisting,
      ignoredUnregisteredRepositories: ignoredUnregistered,
    };
  }
  isSyncParentIssue({
    parentLabels,
    parentEvents = [],
    parentBody,
  }: Parameters<ISyncLogic["isSyncParentIssue"]>[0]): boolean {
    const bodyStr =
      parentBody instanceof BodyVo
        ? parentBody.getValue()
        : String(parentBody ?? "");
    if (
      bodyStr.includes(PROJECT_SYNCED_MARKER) ||
      /<!--\s*ai-sync-child:\s*[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+#\d+\s*-->/i.test(
        bodyStr,
      )
    )
      return true;
    if (bodyStr.includes(PROJECT_DECOMPOSED_MARKER)) return false;
    const cur = this.kanbanLogic.resolveLatestStatus(
      parentLabels,
      parentEvents,
    );
    if (cur?.isSync()) return true;
    if (cur?.isGroup()) return false;
    let kind: "sync" | "other" | null = null,
      maxId = -1;
    for (const ev of parentEvents) {
      if (!ev.event.equals(IssueEventTypeVo.Labeled) || !ev.label) continue;
      const l = ev.label.getValue().trim().toLowerCase(),
        id = ev.id.getValue();
      if (id < maxId) continue;
      if (
        l === "status:sync" ||
        l === "status:projectgroup" ||
        l === "status:taskgroup" ||
        l === "status:backlog" ||
        l === "status:ready"
      ) {
        maxId = id;
        kind = l === "status:sync" ? "sync" : "other";
      }
    }
    return kind === "sync";
  }
  evaluateSyncParentCompletion({
    parentRepository,
    parentState,
    parentLabels,
    parentEvents = [],
    parentBody,
    subIssues,
  }: Parameters<
    ISyncLogic["evaluateSyncParentCompletion"]
  >[0]): ParentProjectCompletionDecisionDto {
    if (
      !this.isSyncParentIssue({
        parentLabels,
        parentEvents,
        parentBody,
      })
    )
      return { shouldComplete: false, reason: "Not a Sync parent issue." };
    const parentStateStr = (
      typeof parentState === "string"
        ? parentState
        : String(parentState?.getValue() ?? "")
    )
      .trim()
      .toLowerCase();
    if (parentStateStr === "closed")
      return { shouldComplete: false, reason: "Parent issue is closed." };
    const parentRepoLower = (
        parentRepository instanceof RepositorySlug
          ? parentRepository.getValue()
          : String(parentRepository ?? "")
      )
        .trim()
        .toLowerCase(),
      bodyStr =
        parentBody instanceof BodyVo
          ? parentBody.getValue()
          : String(parentBody ?? ""),
      expectedMarkerKeys = new Set<string>();
    for (const m of bodyStr.matchAll(SYNC_CHILD_MARKER_RE)) {
      const repoSlug = (m[1] ?? "").trim().toLowerCase(),
        num = Number(m[2] ?? 0);
      if (repoSlug && num > 0) expectedMarkerKeys.add(`${repoSlug}#${num}`);
    }
    if (subIssues.length === 0 && expectedMarkerKeys.size === 0)
      return { shouldComplete: false, reason: "No synced child issues." };
    const stateOf = (st: unknown): string =>
      (typeof st === "string"
        ? st
        : st &&
            typeof (st as { getValue?: () => unknown }).getValue === "function"
          ? String((st as { getValue: () => unknown }).getValue())
          : ""
      )
        .trim()
        .toLowerCase();
    const subKeys = new Set<string>();
    for (const sub of subIssues) {
      const repoKey = (sub.repository ?? parentRepoLower).trim().toLowerCase();
      if (repoKey) subKeys.add(`${repoKey}#${sub.issueNumber.getValue()}`);
    }
    const missingMarkers = [...expectedMarkerKeys].filter(
      (k) => !subKeys.has(k),
    );
    if (missingMarkers.length > 0)
      return {
        shouldComplete: false,
        reason: `Unresolved synced child issue(s): ${missingMarkers.join(", ")}.`,
      };
    const openChildren = subIssues.filter((c) => stateOf(c.state) !== "closed");
    if (openChildren.length > 0)
      return {
        shouldComplete: false,
        reason: `Open synced child issue(s): ${openChildren
          .map(
            (c) =>
              `${c.repository ? c.repository : ""}#${c.issueNumber.getValue()}`,
          )
          .join(", ")}.`,
      };
    return {
      shouldComplete: true,
      reason: `All ${subIssues.length} synced child issue(s) are closed.`,
    };
  }
  resolveSyncParentAssessment({
    parentBody,
    parentLabels = [],
  }: Parameters<
    ISyncLogic["resolveSyncParentAssessment"]
  >[0]): SyncParentAssessmentDto {
    const table = parseRiskTable(
        parentBody instanceof BodyVo
          ? parentBody.getValue()
          : (parentBody ?? ""),
      ),
      fromLabels = this.riskLogic.extractRiskFromLabels(parentLabels),
      labels = new Set(
        parentLabels.map((l) =>
          (typeof l === "string" ? l : l.getValue()).trim().toLowerCase(),
        ),
      ),
      bump = VERSION_BUMP_VALUES.findLast((v) =>
        labels.has(`${LABEL_PREFIX_VERSION}${v}`),
      );
    return {
      impact: table.impact ? new RiskImpact(table.impact) : fromLabels.impact,
      severity: table.severity
        ? new RiskSeverity(table.severity)
        : fromLabels.severity,
      versionBump: bump ? new VersionBumpVo(bump) : null,
    };
  }
}
