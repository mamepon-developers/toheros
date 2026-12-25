import { injectable } from "inversify";
import {
  AUTOMATED_SYSTEM_COMMENT_PREFIXES,
  HUMAN_DECISION_COMMENT_MARKER,
  LABEL_PREFIX_IMPACT,
  LABEL_PREFIX_SEVERITY,
  LABEL_PREFIX_STATUS,
  LABEL_PREFIX_VERSION,
  TRUSTED_AUTHOR_ASSOCIATIONS,
} from "../../../core/entities/constants/index.ts";
import type {
  ClientIssueCommentDto,
  ClientIssueEventDto,
} from "../../../core/entities/dto/index.ts";
import {
  DEFAULT_LOCALE,
  getMessages,
  type SupportedLocale,
} from "../../../core/entities/i18n/index.ts";
import type {
  AuthorAssociationVo,
  ClientActorTypeVo,
  ClientActorVo,
  KanbanStatusValue,
  LabelName,
  RiskLevelValue,
  TextVo,
} from "../../../core/entities/vo/index.ts";
import {
  IssueEventTypeVo,
  KANBAN_STATUS_VALUES,
  KanbanStatus,
  RiskImpact,
  RiskSeverity,
} from "../../../core/entities/vo/index.ts";
import type {
  IKanbanLogic,
  KanbanSyncDecisionDto,
  WaitResumeAnswersDto,
} from "../interfaces/IKanbanLogic.ts";
import { isCrossRepoOnlyParent } from "./CrossRepoParentClassification.ts";

const STATUS_SET = new Set<string>(KANBAN_STATUS_VALUES),
  RISK_SET = new Set<string>(["low", "medium", "high"]),
  toRiskCase = (s: string): RiskLevelValue =>
    s === "low" ? "Low" : s === "high" ? "High" : "Medium";

const WAIT_COMMENT_PREFIXES = [
  HUMAN_DECISION_COMMENT_MARKER,
  "⏸️ **",
  "⚠️ **",
  "🛑 **",
  "❌ **",
] as const;

const isWaitEscalationCommentBody = (rawBody?: string | null): boolean => {
  const trimmed = String(rawBody ?? "").trim();
  if (!trimmed) return false;
  if (trimmed.includes(HUMAN_DECISION_COMMENT_MARKER)) return true;
  return WAIT_COMMENT_PREFIXES.some((p) => trimmed.startsWith(p));
};

@injectable()
export class KanbanLogic implements IKanbanLogic {
  needsEventsForDisambiguation(
    labels: readonly LabelName[],
    triggerLabel?: LabelName | null,
  ): boolean {
    const trig = (triggerLabel?.getValue() ?? "").trim().toLowerCase(),
      lowers = labels.map((l) => l.getValue().toLowerCase());
    return [
      LABEL_PREFIX_STATUS,
      LABEL_PREFIX_IMPACT,
      LABEL_PREFIX_SEVERITY,
      LABEL_PREFIX_VERSION,
    ].some(
      (p) =>
        lowers.filter((l) => l.startsWith(p)).length > 1 &&
        !(trig.startsWith(p) && lowers.includes(trig)),
    );
  }
  pickLatestPrefixedValue(
    labels: readonly LabelName[],
    prefix: "status:" | "impact:" | "severity:",
    validSuffixes: ReadonlySet<string>,
    issueEvents: readonly ClientIssueEventDto[] = [],
    triggerLabel?: LabelName | null,
  ): string {
    const matches: string[] = [];
    for (const raw of labels) {
      const lower = raw.getValue().trim().toLowerCase(),
        suffix = lower.startsWith(prefix) ? lower.slice(prefix.length) : "";
      if (suffix && validSuffixes.has(suffix) && !matches.includes(suffix))
        matches.push(suffix);
    }
    if (matches.length <= 1) return matches[0] ?? "";
    const candidates = new Set(matches);
    let latest = "",
      highestId = -1;
    for (const ev of issueEvents) {
      const lower =
          ev.event.equals(IssueEventTypeVo.Labeled) && ev.label
            ? ev.label.getValue().trim().toLowerCase()
            : "",
        suffix = lower.startsWith(prefix) ? lower.slice(prefix.length) : "",
        evId = ev.id.getValue();
      if (suffix && candidates.has(suffix) && evId >= highestId) {
        highestId = evId;
        latest = suffix;
      }
    }
    const trig = (triggerLabel?.getValue() ?? "").trim().toLowerCase();
    return (
      latest ||
      (trig.startsWith(prefix) && candidates.has(trig.slice(prefix.length))
        ? trig.slice(prefix.length)
        : matches[matches.length - 1])
    );
  }
  resolveLatestStatus(
    labels: readonly LabelName[],
    issueEvents: readonly ClientIssueEventDto[] = [],
    triggerLabel?: LabelName | null,
  ): KanbanStatus | null {
    const key = this.pickLatestPrefixedValue(
      labels,
      LABEL_PREFIX_STATUS,
      STATUS_SET,
      issueEvents,
      triggerLabel,
    );
    return key ? new KanbanStatus(key as KanbanStatusValue) : null;
  }
  isBotLogin(
    login?: TextVo | null,
    userType?: ClientActorTypeVo | null,
  ): boolean {
    const loginStr = login?.getValue() ?? "";
    const typeStr = userType?.getValue() ?? "";
    return (
      typeStr.toLowerCase() === "bot" ||
      loginStr.trim().toLowerCase().endsWith("[bot]")
    );
  }
  isTrustedAuthorAssociation(
    association?: AuthorAssociationVo | null,
    trusted: readonly string[] = TRUSTED_AUTHOR_ASSOCIATIONS,
  ): boolean {
    const a = (association?.getValue() ?? "").trim().toUpperCase();
    return a !== "" && trusted.some((t) => t.toUpperCase() === a);
  }
  filterTrustedAuthors<
    T extends {
      readonly authorAssociation?: AuthorAssociationVo | null;
      readonly user?: ClientActorVo | null;
    },
  >(
    items: readonly T[],
    trusted: readonly string[] = TRUSTED_AUTHOR_ASSOCIATIONS,
  ): T[] {
    return items.filter(
      (it) =>
        this.isBotLogin(it.user?.login, it.user?.type) ||
        this.isTrustedAuthorAssociation(it.authorAssociation, trusted),
    );
  }
  extractHumanAnswersSinceLastWait(
    comments: readonly ClientIssueCommentDto[],
    trusted: readonly string[] = TRUSTED_AUTHOR_ASSOCIATIONS,
  ): WaitResumeAnswersDto {
    let last = -1;
    comments.forEach((c, i) => {
      if (
        this.isBotLogin(c.user?.login, c.user?.type) &&
        isWaitEscalationCommentBody(c.body?.getValue())
      )
        last = i;
    });
    if (last < 0) return { hasWaitComment: false, answers: [] };
    const answers = comments
      .slice(last + 1)
      .filter((c) => {
        const b = c.body?.getValue() ?? "";
        return (
          !this.isBotLogin(c.user?.login, c.user?.type) &&
          this.isTrustedAuthorAssociation(c.authorAssociation, trusted) &&
          b.trim() !== "" &&
          !this.isAutomatedSystemComment(b)
        );
      })
      .map((c) => ({
        author: c.user?.login?.getValue() || "human",
        createdAt: c.createdAt?.getValue() ?? "",
        body: (c.body?.getValue() ?? "").trim(),
      }));
    return { hasWaitComment: true, answers };
  }
  isAutomatedSystemComment(body?: string | null): boolean {
    const t = String(body ?? "").trim();
    return (
      Boolean(t) &&
      AUTOMATED_SYSTEM_COMMENT_PREFIXES.some((p) => t.startsWith(p))
    );
  }

  formatHumanIssueComments(
    comments: readonly ClientIssueCommentDto[],
    maxTotalChars = 12_000,
    locale: SupportedLocale = DEFAULT_LOCALE,
  ): string {
    const msg = getMessages(locale),
      entries = comments
        .filter((c) => {
          const t = (c.body?.getValue() ?? "").trim();
          return (
            Boolean(t) &&
            !this.isBotLogin(c.user?.login, c.user?.type) &&
            !this.isAutomatedSystemComment(t)
          );
        })
        .map((c, i) => {
          const raw = (c.body?.getValue() ?? "").trim();
          return `${msg.humanCommentHeading(i + 1, c.user?.login?.getValue() || "human", c.createdAt?.getValue())}\n${raw.length > 4_000 ? `${raw.slice(0, 4_000)}\n${msg.commentTruncatedSuffix}` : raw}`;
        });
    if (entries.length === 0) return msg.noSupplementalComments;
    const kept: string[] = [];
    let len = 0,
      omitted = 0;
    for (let i = entries.length - 1; i >= 0; i--) {
      const e = entries[i],
        sep = kept.length > 0 ? 2 : 0;
      if (kept.length > 0 && len + sep + e.length > maxTotalChars) {
        omitted = i + 1;
        break;
      }
      if (kept.length === 0 && e.length > maxTotalChars) {
        kept.unshift(e.slice(0, maxTotalChars));
        omitted = i;
        break;
      }
      kept.unshift(e);
      len += sep + e.length;
    }
    return omitted > 0
      ? `${msg.omittedOlderCommentsNotice(omitted)}\n\n${kept.join("\n\n")}`
      : kept.join("\n\n");
  }

  resolveKanbanSyncIntent({
    eventAction,
    triggerLabel,
    currentLabels,
    issueEvents = [],
    hasParent = false,
    subIssueCount = 0,
    parentInDifferentRepository = false,
    linkedPullRequestMerged = false,
    issueBody,
    childrenOnlyInOtherRepositories,
  }: Parameters<
    IKanbanLogic["resolveKanbanSyncIntent"]
  >[0]): KanbanSyncDecisionDto {
    const action = String(eventAction ?? "")
        .trim()
        .toLowerCase(),
      imp = this.pickLatestPrefixedValue(
        currentLabels,
        LABEL_PREFIX_IMPACT,
        RISK_SET,
        issueEvents,
        triggerLabel,
      ),
      sev = this.pickLatestPrefixedValue(
        currentLabels,
        LABEL_PREFIX_SEVERITY,
        RISK_SET,
        issueEvents,
        triggerLabel,
      );
    const impact = imp ? new RiskImpact(toRiskCase(imp)) : null,
      severity = sev ? new RiskSeverity(toRiskCase(sev)) : null;
    if (action === "closed") {
      const prev = this.resolveLatestStatus(currentLabels, issueEvents),
        isProj =
          (!hasParent || parentInDifferentRepository) &&
          (prev?.isGroup() ||
            prev?.isSync() ||
            prev?.equals(KanbanStatus.Done) ||
            subIssueCount > 0) &&
          !isCrossRepoOnlyParent({
            currentStatus: prev,
            body: issueBody,
            childrenOnlyInOtherRepositories,
          });
      return {
        shouldSync: true,
        status: isProj ? KanbanStatus.Done : KanbanStatus.Release,
        impact,
        severity,
        reason: isProj ? "Project closed -> Done." : "Task closed -> Release.",
      };
    }
    const currentStatus = this.resolveLatestStatus(
      currentLabels,
      issueEvents,
      triggerLabel,
    );
    if (
      linkedPullRequestMerged === true &&
      currentStatus?.equals(KanbanStatus.Wait)
    ) {
      const isProj =
        (!hasParent || parentInDifferentRepository) &&
        (currentStatus.isGroup() ||
          currentStatus.equals(KanbanStatus.Done) ||
          subIssueCount > 0) &&
        !isCrossRepoOnlyParent({
          currentStatus,
          body: issueBody,
          childrenOnlyInOtherRepositories,
        });
      return {
        shouldSync: true,
        status: isProj ? KanbanStatus.Done : KanbanStatus.Release,
        impact,
        severity,
        reason: isProj
          ? "Merged PR on Wait project -> Done."
          : "Merged PR on Wait task -> Release.",
      };
    }
    if (action !== "labeled")
      return {
        shouldSync: false,
        status: null,
        impact: null,
        severity: null,
        reason: `Unsupported action "${eventAction}".`,
      };
    const status = this.resolveLatestStatus(
        currentLabels,
        issueEvents,
        triggerLabel,
      ),
      trig = (triggerLabel?.getValue() ?? "").trim().toLowerCase();
    const statusCount = currentLabels.filter((l) =>
      l.getValue().trim().toLowerCase().startsWith(LABEL_PREFIX_STATUS),
    ).length;
    if (
      !trig.startsWith(LABEL_PREFIX_STATUS) &&
      !trig.startsWith(LABEL_PREFIX_IMPACT) &&
      !trig.startsWith(LABEL_PREFIX_SEVERITY) &&
      statusCount <= 1
    )
      return {
        shouldSync: false,
        status: null,
        impact: null,
        severity: null,
        reason: "Untracked label.",
      };
    return status || impact || severity
      ? {
          shouldSync: true,
          status,
          impact,
          severity,
          reason: `Syncing labels (status=${status?.getValue() ?? "none"}).`,
        }
      : {
          shouldSync: false,
          status: null,
          impact: null,
          severity: null,
          reason: "No valid Kanban labels.",
        };
  }
}
