import { ValueObject } from "./ValueObject.ts";

export const KANBAN_STATUS_VALUES = [
  "projectgroup",
  "taskgroup",
  "sync",
  "backlog",
  "ready",
  "inprogress",
  "inreview",
  "release",
  "wait",
  "done",
] as const;
export type KanbanStatusValue = (typeof KANBAN_STATUS_VALUES)[number];

export const REPOSITORY_HIERARCHY_ROLE_VALUES = ["parent", "child"] as const;
export type RepositoryHierarchyRoleValue =
  (typeof REPOSITORY_HIERARCHY_ROLE_VALUES)[number];

export const RISK_LEVEL_VALUES = ["Low", "Medium", "High"] as const;
export type RiskLevelValue = (typeof RISK_LEVEL_VALUES)[number];

export const DISPLAY_LOCALE_VALUES = [
  "ja",
  "en",
  "zh-CN",
  "zh-TW",
  "es",
  "fr",
  "de",
  "ko",
  "pt",
] as const;
export type DisplayLocaleValue = (typeof DISPLAY_LOCALE_VALUES)[number];

function includes<V extends string>(
  values: readonly V[],
  value: unknown,
): value is V {
  return (
    typeof value === "string" && (values as readonly string[]).includes(value)
  );
}

const KANBAN_STATUS_DISPLAY_NAMES: Readonly<Record<KanbanStatusValue, string>> =
  {
    projectgroup: "ProjectGroup",
    taskgroup: "TaskGroup",
    sync: "Sync",
    backlog: "Backlog",
    ready: "Ready",
    inprogress: "InProgress",
    inreview: "InReview",
    release: "Release",
    wait: "Wait",
    done: "Done",
  };

/** Kanban status (ProjectGroup / TaskGroup / Sync + 7 execution/lifecycle statuses). */
export class KanbanStatus extends ValueObject<KanbanStatusValue> {
  static readonly ProjectGroup = new KanbanStatus("projectgroup");
  static readonly TaskGroup = new KanbanStatus("taskgroup");
  static readonly Sync = new KanbanStatus("sync");
  static readonly Backlog = new KanbanStatus("backlog");
  static readonly Ready = new KanbanStatus("ready");
  static readonly InProgress = new KanbanStatus("inprogress");
  static readonly InReview = new KanbanStatus("inreview");
  static readonly Release = new KanbanStatus("release");
  static readonly Wait = new KanbanStatus("wait");
  static readonly Done = new KanbanStatus("done");

  static groupForRole(
    role: RepositoryHierarchyRoleVo | RepositoryHierarchyRoleValue,
  ): KanbanStatus {
    const raw =
      role instanceof RepositoryHierarchyRoleVo ? role.getValue() : role;
    return raw === "parent"
      ? KanbanStatus.ProjectGroup
      : KanbanStatus.TaskGroup;
  }

  /** `ProjectGroup` / `TaskGroup`（リポジトリ内で子 Issue へ分割される親アンブレラステータス）か判定する。 */
  isGroup(): boolean {
    return this.value === "projectgroup" || this.value === "taskgroup";
  }

  /** `Sync`（親リポジトリから影響子リポジトリへ 1Repo1Issue 同期起票する親ステータス）か判定する。 */
  isSync(): boolean {
    return this.value === "sync";
  }

  /** カンバン表示名（例: `"Backlog"`, `"Wait"`, `"TaskGroup"`）を返す。 */
  toDisplayName(): string {
    return KANBAN_STATUS_DISPLAY_NAMES[this.value];
  }

  protected validator(value: KanbanStatusValue): boolean {
    return includes(KANBAN_STATUS_VALUES, value);
  }
}

/** リポジトリの親子役割（`parent`: ProjectGroup/Project、`child`: TaskGroup/Task）。 */
export class RepositoryHierarchyRoleVo extends ValueObject<RepositoryHierarchyRoleValue> {
  static readonly Parent = new RepositoryHierarchyRoleVo("parent");
  static readonly Child = new RepositoryHierarchyRoleVo("child");

  static parse(raw: unknown): RepositoryHierarchyRoleVo | null {
    const v = typeof raw === "string" ? raw.trim().toLowerCase() : "";
    if (v === "parent") return RepositoryHierarchyRoleVo.Parent;
    if (v === "child") return RepositoryHierarchyRoleVo.Child;
    return null;
  }

  get isParent(): boolean {
    return this.value === "parent";
  }

  get parentTerm(): "ProjectGroup" | "TaskGroup" {
    return this.value === "parent" ? "ProjectGroup" : "TaskGroup";
  }

  get childTerm(): "Project" | "Task" {
    return this.value === "parent" ? "Project" : "Task";
  }

  get groupStatus(): KanbanStatus {
    return this.value === "parent"
      ? KanbanStatus.ProjectGroup
      : KanbanStatus.TaskGroup;
  }

  get groupLabel(): "status:projectgroup" | "status:taskgroup" {
    return this.value === "parent" ? "status:projectgroup" : "status:taskgroup";
  }

  /** 定型メッセージ・テンプレート文中の親呼称（`Project` / `ProjectGroup` / `TaskGroup`）と `status:*` ラベルを本ロールに合わせて置換する。 */
  localizeTerms(text: string): string {
    return text
      .replace(
        /\bstatus:(?:projectgroup|taskgroup|project)\b/g,
        this.groupLabel,
      )
      .replace(/\b(?:ProjectGroup|TaskGroup|Project)\b/g, this.parentTerm);
  }

  protected validator(value: RepositoryHierarchyRoleValue): boolean {
    return includes(REPOSITORY_HIERARCHY_ROLE_VALUES, value);
  }
}

/** Risk impact level. */
export class RiskImpact extends ValueObject<RiskLevelValue> {
  static readonly Low = new RiskImpact("Low");
  static readonly Medium = new RiskImpact("Medium");
  static readonly High = new RiskImpact("High");

  protected validator(value: RiskLevelValue): boolean {
    return includes(RISK_LEVEL_VALUES, value);
  }
}

/** Risk severity level. */
export class RiskSeverity extends ValueObject<RiskLevelValue> {
  static readonly Low = new RiskSeverity("Low");
  static readonly Medium = new RiskSeverity("Medium");
  static readonly High = new RiskSeverity("High");

  protected validator(value: RiskLevelValue): boolean {
    return includes(RISK_LEVEL_VALUES, value);
  }
}

/** Display locale (one of `DISPLAY_LOCALE_VALUES`). */
export class DisplayLocale extends ValueObject<DisplayLocaleValue> {
  static readonly Ja = new DisplayLocale("ja");
  static readonly En = new DisplayLocale("en");

  constructor(value: DisplayLocaleValue) {
    if (!includes(DISPLAY_LOCALE_VALUES, value)) {
      throw new RangeError(`Invalid DisplayLocale: ${String(value)}`);
    }
    super(value);
  }

  private static readonly cache = new Map<DisplayLocaleValue, DisplayLocale>([
    ["ja", DisplayLocale.Ja],
    ["en", DisplayLocale.En],
  ]);

  static from(raw: unknown): DisplayLocale {
    if (!includes(DISPLAY_LOCALE_VALUES, raw)) {
      throw new RangeError(`Invalid DisplayLocale: ${String(raw)}`);
    }
    let instance = DisplayLocale.cache.get(raw);
    if (!instance) {
      instance = new DisplayLocale(raw);
      DisplayLocale.cache.set(raw, instance);
    }
    return instance;
  }

  protected validator(value: DisplayLocaleValue): boolean {
    return includes(DISPLAY_LOCALE_VALUES, value);
  }
}
