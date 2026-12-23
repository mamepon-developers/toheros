/**
 * Standard GitHub label names, prefixes, palette colors, and descriptions.
 * Values mirror `src/core/constants.ts` exactly; this module must not depend on `src/`.
 */
export const DEFAULT_AI_LABEL = "AI";

export const LABEL_PREFIX_STATUS = "status:" as const;
export const LABEL_PREFIX_IMPACT = "impact:" as const;
export const LABEL_PREFIX_SEVERITY = "severity:" as const;
export const LABEL_PREFIX_AUTO_RELEASE = "auto-release:" as const;

export const LABEL_STATUS_PROJECTGROUP = `${LABEL_PREFIX_STATUS}projectgroup`;
export const LABEL_STATUS_TASKGROUP = `${LABEL_PREFIX_STATUS}taskgroup`;
export const LABEL_STATUS_SYNC = `${LABEL_PREFIX_STATUS}sync`;
export const LABEL_STATUS_BACKLOG = `${LABEL_PREFIX_STATUS}backlog`;
export const LABEL_STATUS_READY = `${LABEL_PREFIX_STATUS}ready`;
export const LABEL_STATUS_INPROGRESS = `${LABEL_PREFIX_STATUS}inprogress`;
export const LABEL_STATUS_INREVIEW = `${LABEL_PREFIX_STATUS}inreview`;
export const LABEL_STATUS_RELEASE = `${LABEL_PREFIX_STATUS}release`;
export const LABEL_STATUS_WAIT = `${LABEL_PREFIX_STATUS}wait`;
export const LABEL_STATUS_DONE = `${LABEL_PREFIX_STATUS}done`;

export const LABEL_IMPACT_LOW = `${LABEL_PREFIX_IMPACT}low`;
export const LABEL_IMPACT_MEDIUM = `${LABEL_PREFIX_IMPACT}medium`;
export const LABEL_IMPACT_HIGH = `${LABEL_PREFIX_IMPACT}high`;

export const LABEL_SEVERITY_LOW = `${LABEL_PREFIX_SEVERITY}low`;
export const LABEL_SEVERITY_MEDIUM = `${LABEL_PREFIX_SEVERITY}medium`;
export const LABEL_SEVERITY_HIGH = `${LABEL_PREFIX_SEVERITY}high`;

export const LABEL_PREFIX_VERSION = "version:" as const;
export const LABEL_VERSION_MAJOR = `${LABEL_PREFIX_VERSION}major`;
export const LABEL_VERSION_MINOR = `${LABEL_PREFIX_VERSION}minor`;
export const LABEL_VERSION_PATCH = `${LABEL_PREFIX_VERSION}patch`;

export const LABEL_AUTO_RELEASE_ELIGIBLE = `${LABEL_PREFIX_AUTO_RELEASE}eligible`;
export const LABEL_AUTO_RELEASE_BLOCKED = `${LABEL_PREFIX_AUTO_RELEASE}blocked`;
export const LABEL_AI_DISCOVERED = "ai-discovered";
export const LABEL_HUMAN_DECISION_REQUIRED = "human-decision-required";
export const LABEL_DISCUSSION = "discussion";
export const LABEL_DISCUSSION_COLOR = "d876e3";
export const LABEL_DISCUSSION_DESCRIPTION =
  "Requires human discussion and review on meta-path draft PR";

export const DEFAULT_FALLBACK_LABEL_COLOR = "ededed";

/** GitHub Projects v2 single-select color fixed to Blue for `status:sync`. */
export const KANBAN_BOARD_STATUS_SYNC_COLOR = "BLUE" as const;

export const LABEL_COLORS: Readonly<Record<string, string>> = {
  [DEFAULT_AI_LABEL]: "7057ff",
  [LABEL_STATUS_PROJECTGROUP]: "fb8500",
  [LABEL_STATUS_TASKGROUP]: "fb8500",
  [LABEL_STATUS_SYNC]: "1d76db",
  [LABEL_STATUS_BACKLOG]: "cfd3d7",
  [LABEL_STATUS_READY]: "0969da",
  [LABEL_STATUS_INPROGRESS]: "1a7f37",
  [LABEL_STATUS_INREVIEW]: "fbca04",
  [LABEL_STATUS_RELEASE]: "8250df",
  [LABEL_STATUS_WAIT]: "cf222e",
  [LABEL_STATUS_DONE]: "f778ba",
  [LABEL_IMPACT_LOW]: "c2e0c6",
  [LABEL_IMPACT_MEDIUM]: "fef2c0",
  [LABEL_IMPACT_HIGH]: "f9d0c4",
  [LABEL_SEVERITY_LOW]: "bfdadc",
  [LABEL_SEVERITY_MEDIUM]: "f9c513",
  [LABEL_SEVERITY_HIGH]: "d93f0b",
  [LABEL_VERSION_MAJOR]: "b60205",
  [LABEL_VERSION_MINOR]: "1d76db",
  [LABEL_VERSION_PATCH]: "5319e7",
  [LABEL_AUTO_RELEASE_ELIGIBLE]: "0e8a16",
  [LABEL_AUTO_RELEASE_BLOCKED]: "d93f0b",
  [LABEL_AI_DISCOVERED]: "0052cc",
  [LABEL_HUMAN_DECISION_REQUIRED]: "b60205",
};

export const LABEL_DESCRIPTIONS: Readonly<Record<string, string>> = {
  [DEFAULT_AI_LABEL]: "Eligible for autonomous AI implementation",
  [LABEL_STATUS_PROJECTGROUP]:
    "Kanban Status: ProjectGroup (Orange - parent repository umbrella)",
  [LABEL_STATUS_TASKGROUP]:
    "Kanban Status: TaskGroup (Orange - child repository task umbrella)",
  [LABEL_STATUS_SYNC]:
    "Kanban Status: Sync (Blue - parent cross-repository issue sync)",
  [LABEL_STATUS_BACKLOG]: "Kanban Status: Backlog (Gray)",
  [LABEL_STATUS_READY]: "Kanban Status: Ready (Blue - triggers AI Implementer)",
  [LABEL_STATUS_INPROGRESS]: "Kanban Status: InProgress (Green)",
  [LABEL_STATUS_INREVIEW]: "Kanban Status: InReview (Yellow)",
  [LABEL_STATUS_RELEASE]:
    "Kanban Status: Release (Purple - task completion status)",
  [LABEL_STATUS_WAIT]: "Kanban Status: Wait (Red - requires human decision)",
  [LABEL_STATUS_DONE]: "Kanban Status: Done (Pink - Project completion status)",
  [LABEL_IMPACT_LOW]: "System Impact: Low",
  [LABEL_IMPACT_MEDIUM]: "System Impact: Medium",
  [LABEL_IMPACT_HIGH]: "System Impact: High",
  [LABEL_SEVERITY_LOW]: "Business/Functional Severity: Low",
  [LABEL_SEVERITY_MEDIUM]: "Business/Functional Severity: Medium",
  [LABEL_SEVERITY_HIGH]: "Business/Functional Severity: High",
  [LABEL_VERSION_MAJOR]: "SemVer: Major (breaking change)",
  [LABEL_VERSION_MINOR]: "SemVer: Minor (backward-compatible feature)",
  [LABEL_VERSION_PATCH]: "SemVer: Patch (backward-compatible fix)",
  [LABEL_AUTO_RELEASE_ELIGIBLE]:
    "Eligible for auto-merge & Release upon human approval",
  [LABEL_AUTO_RELEASE_BLOCKED]:
    "Escalated to Wait; requires human release decision",
  [LABEL_AI_DISCOVERED]: "Autonomously discovered improvement issue by AI loop",
  [LABEL_HUMAN_DECISION_REQUIRED]:
    "Requires human review or decision (paired with status:wait)",
};

/** Comment prefixes posted by the workflow itself (excluded from human instruction context). */
export const AUTOMATED_SYSTEM_COMMENT_PREFIXES: readonly string[] = [
  "<!-- toheros:human-decision -->",
  "⏸️ **",
  "⚠️ **",
  "❌ **",
  "✅ **AI Review Gate",
  "🛑 **AI Review Gate",
  "🔄 **PR #",
  "🚀 **Release",
  "🗂️ **ProjectGroup",
  "🗂️ **TaskGroup",
  "🗂️ **Project",
  "🎉 **ProjectGroup",
  "🎉 **TaskGroup",
  "🎉 **Project",
  "🔄 **Sync",
  "🔀 **",
];
