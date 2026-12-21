import {
  BRANCH_PATTERN_ISSUE_NUMBER_PLACEHOLDER,
  CLAUDE_ROLE_KEYS,
  type ClaudeRoleKey,
} from "../constants/WorkflowDefaultsConst.ts";
import { BranchName } from "./GitHubTargetVo.ts";
import type { GuardrailsPlain } from "./GuardrailsVo.ts";
import type { Nullable } from "./NullableVo.ts";
import { StructVo } from "./StructVo.ts";
import { TagBranchPatternVo } from "./TagBranchPatternVo.ts";
import { TextVo, TitleVo } from "./TextVo.ts";
import { ValueObject } from "./ValueObject.ts";
import {
  KANBAN_STATUS_VALUES,
  type KanbanStatusValue,
  type RepositoryHierarchyRoleValue,
} from "./WorkflowDomainVo.ts";

/** Board のカスタムフィールド名（Status / Impact / Severity）。いずれも空・空白のみは不正。 */
export type BoardFieldsPlain = Readonly<
  Record<"status" | "impact" | "severity", string>
>;

export class BoardFieldsVo extends StructVo<{
  readonly status: TitleVo;
  readonly impact: TitleVo;
  readonly severity: TitleVo;
}> {
  static fromPlain(plain: BoardFieldsPlain): BoardFieldsVo {
    return new BoardFieldsVo({
      status: new TitleVo(plain.status),
      impact: new TitleVo(plain.impact),
      severity: new TitleVo(plain.severity),
    });
  }

  get status(): TitleVo {
    return this.value.status;
  }
  get impact(): TitleVo {
    return this.value.impact;
  }
  get severity(): TitleVo {
    return this.value.severity;
  }

  toPlain(): BoardFieldsPlain {
    return {
      status: this.status.getValue(),
      impact: this.impact.getValue(),
      severity: this.severity.getValue(),
    };
  }
}

/** カンバンステータスごとの Board 上のオプション名。全ステータスの定義が必須で、空名は不正。 */
export type StatusOptionMapPlain = Readonly<Record<KanbanStatusValue, string>>;

export class StatusOptionMapVo extends StructVo<
  Readonly<Record<KanbanStatusValue, TitleVo>>
> {
  static fromPlain(plain: StatusOptionMapPlain): StatusOptionMapVo {
    const members = {} as Record<KanbanStatusValue, TitleVo>;
    for (const status of KANBAN_STATUS_VALUES)
      members[status] = new TitleVo(plain[status]);
    return new StatusOptionMapVo(members);
  }

  protected override validator(
    members: Readonly<Record<KanbanStatusValue, TitleVo>>,
  ): boolean {
    return (
      super.validator(members) &&
      Object.keys(members).length === KANBAN_STATUS_VALUES.length &&
      KANBAN_STATUS_VALUES.every((status) => status in members)
    );
  }

  get(status: KanbanStatusValue): TitleVo {
    return this.value[status];
  }
  get projectgroup(): TitleVo {
    return this.value.projectgroup;
  }
  get taskgroup(): TitleVo {
    return this.value.taskgroup;
  }
  get sync(): TitleVo {
    return this.value.sync;
  }
  get backlog(): TitleVo {
    return this.value.backlog;
  }
  get ready(): TitleVo {
    return this.value.ready;
  }
  get inprogress(): TitleVo {
    return this.value.inprogress;
  }
  get inreview(): TitleVo {
    return this.value.inreview;
  }
  get release(): TitleVo {
    return this.value.release;
  }
  get wait(): TitleVo {
    return this.value.wait;
  }
  get done(): TitleVo {
    return this.value.done;
  }

  toPlain(): StatusOptionMapPlain {
    const out = {} as Record<KanbanStatusValue, string>;
    for (const status of KANBAN_STATUS_VALUES)
      out[status] = this.value[status].getValue();
    return out;
  }
}

export const REPO_COMMAND_KEYS = [
  "setup",
  "install",
  "lint",
  "typecheck",
  "build",
  "test",
  "smokeTest",
] as const;
export type RepoCommandKey = (typeof REPO_COMMAND_KEYS)[number];
/** シェル実行境界・プロンプト JSON 出力向けのプレーン文字列コマンド集合。 */
export type RepoCommandsPlain = Readonly<Record<RepoCommandKey, string>>;

/** リポジトリのコマンド設定。空文字は「未設定（実行しない）」を表すため許容する。 */
export class RepoCommandsVo extends StructVo<
  Readonly<Record<RepoCommandKey, TextVo>>
> {
  static fromPlain(
    plain: Omit<RepoCommandsPlain, "setup"> & { readonly setup?: string },
  ): RepoCommandsVo {
    const members = {} as Record<RepoCommandKey, TextVo>;
    for (const key of REPO_COMMAND_KEYS)
      members[key] = new TextVo(
        key === "setup"
          ? plain.setup === undefined
            ? ""
            : plain.setup
          : plain[key],
      );
    return new RepoCommandsVo(members);
  }

  protected override validator(
    members: Readonly<Record<RepoCommandKey, TextVo>>,
  ): boolean {
    return (
      super.validator(members) &&
      Object.keys(members).length === REPO_COMMAND_KEYS.length &&
      REPO_COMMAND_KEYS.every((key) => key in members)
    );
  }

  get setup(): TextVo {
    return this.value.setup;
  }
  get install(): TextVo {
    return this.value.install;
  }
  get lint(): TextVo {
    return this.value.lint;
  }
  get typecheck(): TextVo {
    return this.value.typecheck;
  }
  get build(): TextVo {
    return this.value.build;
  }
  get test(): TextVo {
    return this.value.test;
  }
  get smokeTest(): TextVo {
    return this.value.smokeTest;
  }

  toPlain(): RepoCommandsPlain {
    const out = {} as Record<RepoCommandKey, string>;
    for (const key of REPO_COMMAND_KEYS) out[key] = this.value[key].getValue();
    return out;
  }
}

/**
 * ブランチ名パターン。`{{ISSUE_NUMBER}}` をちょうど 1 回含み、展開後が有効な {@link BranchName}
 * になるものだけが有効。
 */
export class BranchPatternVo extends ValueObject<string> {
  protected validator(value: string): boolean {
    if (typeof value !== "string") return false;
    if (value.split(BRANCH_PATTERN_ISSUE_NUMBER_PLACEHOLDER).length - 1 !== 1)
      return false;
    const expanded = value.replace(
      BRANCH_PATTERN_ISSUE_NUMBER_PLACEHOLDER,
      "1",
    );
    return !/\{\{|\}\}/.test(expanded) && new BranchName(expanded).isValid();
  }

  override toString(): string {
    return typeof this.value === "string" ? this.value : String(this.value);
  }
}

export type BranchPatternsPlain = Readonly<
  Record<"projectBase" | "issue" | "childIssue" | "tag", string>
>;

/** プロジェクト統合ブランチ / Issue / 子 Issue / tag ブランチのブランチ名パターン。 */
export class BranchPatternsVo extends StructVo<{
  readonly projectBase: BranchPatternVo;
  readonly issue: BranchPatternVo;
  readonly childIssue: BranchPatternVo;
  readonly tag: TagBranchPatternVo;
}> {
  static fromPlain(
    plain: Omit<BranchPatternsPlain, "tag"> & { readonly tag?: string },
  ): BranchPatternsVo {
    return new BranchPatternsVo({
      projectBase: new BranchPatternVo(plain.projectBase),
      issue: new BranchPatternVo(plain.issue),
      childIssue: new BranchPatternVo(plain.childIssue),
      tag:
        plain.tag === undefined
          ? TagBranchPatternVo.default()
          : new TagBranchPatternVo(plain.tag),
    });
  }

  get projectBase(): BranchPatternVo {
    return this.value.projectBase;
  }
  get issue(): BranchPatternVo {
    return this.value.issue;
  }
  get childIssue(): BranchPatternVo {
    return this.value.childIssue;
  }
  get tag(): TagBranchPatternVo {
    return this.value.tag;
  }

  toPlain(): BranchPatternsPlain {
    return {
      projectBase: this.projectBase.getValue(),
      issue: this.issue.getValue(),
      childIssue: this.childIssue.getValue(),
      tag: this.tag.getValue(),
    };
  }
}

/**
 * PR 本文テンプレートの上書き相対パス VO。
 * 空文字（既定テンプレート使用）またはリポジトリ内相対パスのみ有効とし、絶対パス・ドライブ文字・`..` を拒否する。
 */
export class TemplatePathVo extends ValueObject<string> {
  protected validator(value: string): boolean {
    if (typeof value !== "string") return false;
    if (value === "") return true;
    return (
      value === value.trim() &&
      !/^[\\/]/.test(value) &&
      !/^[A-Za-z]:/.test(value) &&
      !value.split(/[\\/]/).includes("..")
    );
  }

  override toString(): string {
    return typeof this.value === "string" ? this.value : String(this.value);
  }
}

export type PullRequestTemplatePlain = Readonly<
  Record<"titleTemplate" | "bodyTemplatePath", string>
>;

export class PullRequestTemplateVo extends StructVo<{
  readonly titleTemplate: TitleVo;
  readonly bodyTemplatePath: TemplatePathVo;
}> {
  static fromPlain(plain: PullRequestTemplatePlain): PullRequestTemplateVo {
    return new PullRequestTemplateVo({
      titleTemplate: new TitleVo(plain.titleTemplate),
      bodyTemplatePath: new TemplatePathVo(plain.bodyTemplatePath),
    });
  }

  get titleTemplate(): TitleVo {
    return this.value.titleTemplate;
  }
  get bodyTemplatePath(): TemplatePathVo {
    return this.value.bodyTemplatePath;
  }

  toPlain(): PullRequestTemplatePlain {
    return {
      titleTemplate: this.titleTemplate.getValue(),
      bodyTemplatePath: this.bodyTemplatePath.getValue(),
    };
  }
}

export type PullRequestTemplatesPlain = {
  readonly issue: PullRequestTemplatePlain;
  readonly projectIntegration: PullRequestTemplatePlain;
};

export class PullRequestTemplatesVo extends StructVo<{
  readonly issue: PullRequestTemplateVo;
  readonly projectIntegration: PullRequestTemplateVo;
}> {
  static fromPlain(plain: PullRequestTemplatesPlain): PullRequestTemplatesVo {
    return new PullRequestTemplatesVo({
      issue: PullRequestTemplateVo.fromPlain(plain.issue),
      projectIntegration: PullRequestTemplateVo.fromPlain(
        plain.projectIntegration,
      ),
    });
  }

  get issue(): PullRequestTemplateVo {
    return this.value.issue;
  }
  get projectIntegration(): PullRequestTemplateVo {
    return this.value.projectIntegration;
  }

  toPlain(): PullRequestTemplatesPlain {
    return {
      issue: this.issue.toPlain(),
      projectIntegration: this.projectIntegration.toPlain(),
    };
  }
}

export const OIDC_CONFIG_KEYS = [
  "federationRuleId",
  "organizationId",
  "serviceAccountId",
  "workspaceId",
  "audience",
] as const;
export type OidcConfigKey = (typeof OIDC_CONFIG_KEYS)[number];
export type AnthropicOidcPlain = Readonly<Record<OidcConfigKey, string>>;
/** `src/repository`（保護パス）の CLI 認証境界向けプレーン型。 */
export type AnthropicRepositoryConfigPlain = {
  readonly oidc: AnthropicOidcPlain;
};

const DEFAULT_ANTHROPIC_OIDC_AUDIENCE = "https://api.anthropic.com";

export class AnthropicOidcVo extends StructVo<{
  readonly federationRuleId: TextVo;
  readonly organizationId: TextVo;
  readonly serviceAccountId: TextVo;
  readonly workspaceId: TextVo;
  readonly audience: TitleVo;
}> {
  static fromPlain(plain: AnthropicOidcPlain): AnthropicOidcVo {
    return new AnthropicOidcVo({
      federationRuleId: new TextVo(plain.federationRuleId),
      organizationId: new TextVo(plain.organizationId),
      serviceAccountId: new TextVo(plain.serviceAccountId),
      workspaceId: new TextVo(plain.workspaceId),
      audience: new TitleVo(plain.audience),
    });
  }

  static fromPartial(
    plain?: Partial<AnthropicOidcPlain> | null,
  ): AnthropicOidcVo {
    const rawAudience = (plain?.audience ?? "").trim();
    return AnthropicOidcVo.fromPlain({
      federationRuleId: plain?.federationRuleId ?? "",
      organizationId: plain?.organizationId ?? "",
      serviceAccountId: plain?.serviceAccountId ?? "",
      workspaceId: plain?.workspaceId ?? "",
      audience: rawAudience || DEFAULT_ANTHROPIC_OIDC_AUDIENCE,
    });
  }

  get federationRuleId(): TextVo {
    return this.value.federationRuleId;
  }
  get organizationId(): TextVo {
    return this.value.organizationId;
  }
  get serviceAccountId(): TextVo {
    return this.value.serviceAccountId;
  }
  get workspaceId(): TextVo {
    return this.value.workspaceId;
  }
  get audience(): TitleVo {
    return this.value.audience;
  }

  toPlain(): AnthropicOidcPlain {
    return {
      federationRuleId: this.federationRuleId.getValue(),
      organizationId: this.organizationId.getValue(),
      serviceAccountId: this.serviceAccountId.getValue(),
      workspaceId: this.workspaceId.getValue(),
      audience: this.audience.getValue(),
    };
  }
}

export type AnthropicModelsPlain = Readonly<Record<ClaudeRoleKey, string>>;

export class AnthropicModelsVo extends StructVo<
  Readonly<Record<ClaudeRoleKey, TitleVo>>
> {
  static fromPlain(plain: AnthropicModelsPlain): AnthropicModelsVo {
    const members = {} as Record<ClaudeRoleKey, TitleVo>;
    for (const role of CLAUDE_ROLE_KEYS)
      members[role] = new TitleVo(plain[role]);
    return new AnthropicModelsVo(members);
  }

  protected override validator(
    members: Readonly<Record<ClaudeRoleKey, TitleVo>>,
  ): boolean {
    return (
      super.validator(members) &&
      Object.keys(members).length === CLAUDE_ROLE_KEYS.length &&
      CLAUDE_ROLE_KEYS.every((role) => role in members)
    );
  }

  get(role: ClaudeRoleKey): TitleVo {
    return this.value[role];
  }
  get specWriter(): TitleVo {
    return this.value.specWriter;
  }
  get projectDecomposer(): TitleVo {
    return this.value.projectDecomposer;
  }
  get implementer(): TitleVo {
    return this.value.implementer;
  }
  get prReviser(): TitleVo {
    return this.value.prReviser;
  }
  get conflictResolver(): TitleVo {
    return this.value.conflictResolver;
  }
  get reviewJudge(): TitleVo {
    return this.value.reviewJudge;
  }
  get specDecider(): TitleVo {
    return this.value.specDecider;
  }
  get implementDecider(): TitleVo {
    return this.value.implementDecider;
  }
  get reviseDecider(): TitleVo {
    return this.value.reviseDecider;
  }
  get acceptanceChecker(): TitleVo {
    return this.value.acceptanceChecker;
  }
  get revisionSummarizer(): TitleVo {
    return this.value.revisionSummarizer;
  }
  get issueDiscoverer(): TitleVo {
    return this.value.issueDiscoverer;
  }

  toPlain(): AnthropicModelsPlain {
    const out = {} as Record<ClaudeRoleKey, string>;
    for (const role of CLAUDE_ROLE_KEYS)
      out[role] = this.value[role].getValue();
    return out;
  }
}

export type AnthropicEffortsPlain = Readonly<Record<ClaudeRoleKey, string>>;

export class AnthropicEffortsVo extends StructVo<
  Readonly<Record<ClaudeRoleKey, TextVo>>
> {
  static fromPlain(plain: AnthropicEffortsPlain): AnthropicEffortsVo {
    const members = {} as Record<ClaudeRoleKey, TextVo>;
    for (const role of CLAUDE_ROLE_KEYS)
      members[role] = new TextVo(plain[role]);
    return new AnthropicEffortsVo(members);
  }

  protected override validator(
    members: Readonly<Record<ClaudeRoleKey, TextVo>>,
  ): boolean {
    return (
      super.validator(members) &&
      Object.keys(members).length === CLAUDE_ROLE_KEYS.length &&
      CLAUDE_ROLE_KEYS.every((role) => role in members)
    );
  }

  get(role: ClaudeRoleKey): TextVo {
    return this.value[role];
  }
  get specWriter(): TextVo {
    return this.value.specWriter;
  }
  get projectDecomposer(): TextVo {
    return this.value.projectDecomposer;
  }
  get implementer(): TextVo {
    return this.value.implementer;
  }
  get prReviser(): TextVo {
    return this.value.prReviser;
  }
  get conflictResolver(): TextVo {
    return this.value.conflictResolver;
  }
  get reviewJudge(): TextVo {
    return this.value.reviewJudge;
  }
  get specDecider(): TextVo {
    return this.value.specDecider;
  }
  get implementDecider(): TextVo {
    return this.value.implementDecider;
  }
  get reviseDecider(): TextVo {
    return this.value.reviseDecider;
  }
  get acceptanceChecker(): TextVo {
    return this.value.acceptanceChecker;
  }
  get revisionSummarizer(): TextVo {
    return this.value.revisionSummarizer;
  }
  get issueDiscoverer(): TextVo {
    return this.value.issueDiscoverer;
  }

  toPlain(): AnthropicEffortsPlain {
    const out = {} as Record<ClaudeRoleKey, string>;
    for (const role of CLAUDE_ROLE_KEYS)
      out[role] = this.value[role].getValue();
    return out;
  }
}

/** ロール別の `--max-budget-usd` 上限値 VO。0 より大きい有限数のみ許可する。 */
export class UsdBudgetVo extends ValueObject<number> {
  protected validator(value: number): boolean {
    return typeof value === "number" && Number.isFinite(value) && value > 0;
  }
}

export type AnthropicMaxBudgetUsdPlain = Readonly<
  Record<ClaudeRoleKey, number | null>
>;
export type AnthropicMaxBudgetUsdMembers = Readonly<
  Record<ClaudeRoleKey, Nullable<UsdBudgetVo>>
>;

export class AnthropicMaxBudgetUsdVo extends ValueObject<AnthropicMaxBudgetUsdMembers> {
  constructor(members: AnthropicMaxBudgetUsdMembers) {
    super(
      (typeof members === "object" && members !== null
        ? Object.freeze({ ...members })
        : members) as AnthropicMaxBudgetUsdMembers,
    );
  }

  static fromPlain(plain: AnthropicMaxBudgetUsdPlain): AnthropicMaxBudgetUsdVo {
    const members = {} as Record<ClaudeRoleKey, Nullable<UsdBudgetVo>>;
    for (const role of CLAUDE_ROLE_KEYS) {
      const raw = plain[role];
      members[role] = raw === null ? null : new UsdBudgetVo(raw);
    }
    return new AnthropicMaxBudgetUsdVo(members);
  }

  protected validator(members: AnthropicMaxBudgetUsdMembers): boolean {
    return (
      typeof members === "object" &&
      members !== null &&
      !Array.isArray(members) &&
      Object.keys(members).length === CLAUDE_ROLE_KEYS.length &&
      CLAUDE_ROLE_KEYS.every((role) => {
        if (!(role in members)) return false;
        const entry = members[role];
        return (
          entry === null || (entry instanceof UsdBudgetVo && entry.isValid())
        );
      })
    );
  }

  override equals(
    other: ValueObject<AnthropicMaxBudgetUsdMembers> | null | undefined,
  ): boolean {
    if (other === null || other === undefined) return false;
    if (other.constructor !== this.constructor) return false;
    const mine = this.value,
      theirs = other.getValue();
    if (
      typeof mine !== "object" ||
      mine === null ||
      typeof theirs !== "object" ||
      theirs === null
    )
      return false;
    return (
      Object.keys(mine).length === Object.keys(theirs).length &&
      CLAUDE_ROLE_KEYS.every((role) => {
        const a = mine[role],
          b = theirs[role];
        if (a === null || b === null) return a === b;
        return a !== undefined && b !== undefined && a.equals(b);
      })
    );
  }

  get(role: ClaudeRoleKey): Nullable<UsdBudgetVo> {
    return this.value[role];
  }
  get specWriter(): Nullable<UsdBudgetVo> {
    return this.value.specWriter;
  }
  get projectDecomposer(): Nullable<UsdBudgetVo> {
    return this.value.projectDecomposer;
  }
  get implementer(): Nullable<UsdBudgetVo> {
    return this.value.implementer;
  }
  get prReviser(): Nullable<UsdBudgetVo> {
    return this.value.prReviser;
  }
  get conflictResolver(): Nullable<UsdBudgetVo> {
    return this.value.conflictResolver;
  }
  get reviewJudge(): Nullable<UsdBudgetVo> {
    return this.value.reviewJudge;
  }
  get specDecider(): Nullable<UsdBudgetVo> {
    return this.value.specDecider;
  }
  get implementDecider(): Nullable<UsdBudgetVo> {
    return this.value.implementDecider;
  }
  get reviseDecider(): Nullable<UsdBudgetVo> {
    return this.value.reviseDecider;
  }
  get acceptanceChecker(): Nullable<UsdBudgetVo> {
    return this.value.acceptanceChecker;
  }
  get revisionSummarizer(): Nullable<UsdBudgetVo> {
    return this.value.revisionSummarizer;
  }
  get issueDiscoverer(): Nullable<UsdBudgetVo> {
    return this.value.issueDiscoverer;
  }

  toPlain(): AnthropicMaxBudgetUsdPlain {
    const out = {} as Record<ClaudeRoleKey, number | null>;
    for (const role of CLAUDE_ROLE_KEYS)
      out[role] = this.value[role]?.getValue() ?? null;
    return out;
  }
}

export type AnthropicConfigPlain = {
  readonly oidc: AnthropicOidcPlain;
  readonly models: AnthropicModelsPlain;
  readonly efforts: AnthropicEffortsPlain;
  readonly maxBudgetUsd: AnthropicMaxBudgetUsdPlain;
};

export class AnthropicConfigVo extends StructVo<{
  readonly oidc: AnthropicOidcVo;
  readonly models: AnthropicModelsVo;
  readonly efforts: AnthropicEffortsVo;
  readonly maxBudgetUsd: AnthropicMaxBudgetUsdVo;
}> {
  static fromPlain(plain: AnthropicConfigPlain): AnthropicConfigVo {
    return new AnthropicConfigVo({
      oidc: AnthropicOidcVo.fromPlain(plain.oidc),
      models: AnthropicModelsVo.fromPlain(plain.models),
      efforts: AnthropicEffortsVo.fromPlain(plain.efforts),
      maxBudgetUsd: AnthropicMaxBudgetUsdVo.fromPlain(plain.maxBudgetUsd),
    });
  }

  get oidc(): AnthropicOidcVo {
    return this.value.oidc;
  }
  get models(): AnthropicModelsVo {
    return this.value.models;
  }
  get efforts(): AnthropicEffortsVo {
    return this.value.efforts;
  }
  get maxBudgetUsd(): AnthropicMaxBudgetUsdVo {
    return this.value.maxBudgetUsd;
  }

  toPlain(): AnthropicConfigPlain {
    return {
      oidc: this.oidc.toPlain(),
      models: this.models.toPlain(),
      efforts: this.efforts.toPlain(),
      maxBudgetUsd: this.maxBudgetUsd.toPlain(),
    };
  }
}

/** プロンプト向けの親子リポジトリ 1 要素（平文）。 */
export type PromptRepositoryLinkPlain = {
  readonly slug: string;
  readonly role?: string;
  readonly description?: string;
};

/** プロンプト（`REPO_CONFIG_JSON`）へ埋め込むための平文リポジトリ設定。 */
export type PromptRepoConfigPlain = {
  readonly aiLabel: string;
  readonly language: string;
  readonly commands: RepoCommandsPlain;
  readonly guardrails: GuardrailsPlain;
  readonly loop: {
    readonly focusAreas: readonly string[];
  };
  readonly repositories?: {
    readonly role?: RepositoryHierarchyRoleValue;
    readonly children: readonly PromptRepositoryLinkPlain[];
    readonly parents: readonly PromptRepositoryLinkPlain[];
  };
};
