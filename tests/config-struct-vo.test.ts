import "reflect-metadata";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  CLAUDE_DEFAULT_MODELS,
  CLAUDE_ROLE_KEYS,
  type ClaudeRoleKey,
} from "../core/entities/constants/index.ts";
import {
  AnthropicConfigVo,
  AnthropicEffortsVo,
  AnthropicMaxBudgetUsdVo,
  AnthropicModelsVo,
  AnthropicOidcVo,
  BoardFieldsVo,
  BranchPatternsVo,
  BranchPatternVo,
  CountVo,
  DisplayLocale,
  FlagVo,
  KANBAN_STATUS_VALUES,
  type KanbanStatusValue,
  LabelName,
  PullRequestTemplatesVo,
  PullRequestTemplateVo,
  RepoCommandsVo,
  StatusOptionMapVo,
  StructVo,
  TemplatePathVo,
  TextVo,
  TitleVo,
  UsdBudgetVo,
  ValueObject,
} from "../core/entities/vo/index.ts";
import { DI_TYPES } from "../src/DITypes.ts";
import { createContainer } from "../src/di.config.ts";
import type { IConfigLogic } from "../src/logic/interfaces/IConfigLogic.ts";

const VALID_STATUSES: Readonly<Record<KanbanStatusValue, string>> = {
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

const VALID_COMMANDS = {
  setup: "",
  install: "pnpm install --frozen-lockfile",
  lint: "pnpm lint:check",
  typecheck: "pnpm typecheck",
  build: "",
  test: "pnpm test",
  smokeTest: "",
} as const;

const VALID_BRANCHES = {
  projectBase: "feature/base-issue-{{ISSUE_NUMBER}}",
  issue: "feature/issue-{{ISSUE_NUMBER}}",
  childIssue: "feature/issue-{{ISSUE_NUMBER}}",
  tag: "feature/tag-{{VERSION}}",
} as const;

const VALID_OIDC = {
  federationRuleId: "fdrl_1",
  organizationId: "org_1",
  serviceAccountId: "",
  workspaceId: "",
  audience: "https://api.anthropic.com",
} as const;

const makeRoleStrings = (val: string): Record<ClaudeRoleKey, string> => {
  const out = {} as Record<ClaudeRoleKey, string>;
  for (const r of CLAUDE_ROLE_KEYS) out[r] = val;
  return out;
};

const makeRoleBudgets = (
  val: number | null,
): Record<ClaudeRoleKey, number | null> => {
  const out = {} as Record<ClaudeRoleKey, number | null>;
  for (const r of CLAUDE_ROLE_KEYS) out[r] = val;
  return out;
};

class OtherFieldsVo extends StructVo<{
  readonly status: TitleVo;
  readonly impact: TitleVo;
  readonly severity: TitleVo;
}> {}

describe("設定系構造体 VO の等価性・不変性・不正値拒否 (#592)", () => {
  it("BoardFieldsVo: 等価性・不変性・空文字や非 VO メンバーの拒否", () => {
    const raw = { status: "Status", impact: "Impact", severity: "Severity" };
    const a = BoardFieldsVo.fromPlain(raw);
    const b = BoardFieldsVo.fromPlain({ ...raw });
    const diff = BoardFieldsVo.fromPlain({ ...raw, status: "State" });
    const otherClass = new OtherFieldsVo({
      status: new TitleVo("Status"),
      impact: new TitleVo("Impact"),
      severity: new TitleVo("Severity"),
    });

    assert.equal(a.isValid(), true);
    assert.equal(a.equals(b), true);
    assert.equal(a.equals(diff), false);
    assert.equal(a.equals(otherClass as unknown as BoardFieldsVo), false);
    assert.equal(a.equals(null), false);
    assert.deepEqual(a.toPlain(), raw);

    assert.equal(Object.isFrozen(a.getValue()), true);
    raw.status = "Mutated";
    assert.equal(a.status.getValue(), "Status");
    assert.throws(() => {
      (a.getValue() as { status: TitleVo }).status = new TitleVo("X");
    }, TypeError);

    assert.equal(
      BoardFieldsVo.fromPlain({ ...raw, status: "   " }).isValid(),
      false,
    );
    assert.equal(
      new BoardFieldsVo({
        status: "Status" as unknown as TitleVo,
        impact: new TitleVo("Impact"),
        severity: new TitleVo("Severity"),
      }).isValid(),
      false,
    );
  });

  it("StatusOptionMapVo: 8 ステータス全定義の検証・等価性・不変性・不正値拒否", () => {
    const a = StatusOptionMapVo.fromPlain(VALID_STATUSES);
    const b = StatusOptionMapVo.fromPlain({ ...VALID_STATUSES });
    const diff = StatusOptionMapVo.fromPlain({
      ...VALID_STATUSES,
      wait: "OnHold",
    });

    assert.equal(a.isValid(), true);
    assert.equal(a.equals(b), true);
    assert.equal(a.equals(diff), false);
    assert.equal(a.get("inprogress").getValue(), "InProgress");
    assert.equal(a.wait.getValue(), "Wait");
    assert.deepEqual(a.toPlain(), VALID_STATUSES);
    assert.equal(Object.isFrozen(a.getValue()), true);

    assert.equal(
      StatusOptionMapVo.fromPlain({ ...VALID_STATUSES, done: "" }).isValid(),
      false,
    );
    const missing = { ...a.getValue() } as Record<string, TitleVo>;
    delete missing.done;
    assert.equal(
      new StatusOptionMapVo(
        missing as Readonly<Record<KanbanStatusValue, TitleVo>>,
      ).isValid(),
      false,
    );
  });

  it("RepoCommandsVo: 空文字許容・等価性・不変性・不正値拒否・TextVo 文字列化互換", () => {
    const a = RepoCommandsVo.fromPlain(VALID_COMMANDS);
    const b = RepoCommandsVo.fromPlain({ ...VALID_COMMANDS });
    const diff = RepoCommandsVo.fromPlain({
      ...VALID_COMMANDS,
      smokeTest: "bash smoke.sh",
    });

    assert.equal(a.isValid(), true);
    assert.equal(a.equals(b), true);
    assert.equal(a.equals(diff), false);
    assert.equal(a.build.getValue(), "");
    assert.equal(a.setup.getValue(), "");
    assert.equal(String(a.test), "pnpm test");
    assert.deepEqual(a.toPlain(), VALID_COMMANDS);
    assert.equal(Object.isFrozen(a.getValue()), true);
    const withoutSetup = RepoCommandsVo.fromPlain({
      install: VALID_COMMANDS.install,
      lint: VALID_COMMANDS.lint,
      typecheck: VALID_COMMANDS.typecheck,
      build: VALID_COMMANDS.build,
      test: VALID_COMMANDS.test,
      smokeTest: VALID_COMMANDS.smokeTest,
    });
    assert.equal(withoutSetup.equals(a), true);
    assert.equal(
      RepoCommandsVo.fromPlain({
        ...VALID_COMMANDS,
        setup: 42 as unknown as string,
      }).isValid(),
      false,
    );

    assert.equal(
      RepoCommandsVo.fromPlain({
        ...VALID_COMMANDS,
        test: 123 as unknown as string,
      }).isValid(),
      false,
    );
    const missing = { ...a.getValue() } as Record<string, TextVo>;
    delete missing.smokeTest;
    assert.equal(new RepoCommandsVo(missing as never).isValid(), false);
  });

  it("BranchPatternVo / BranchPatternsVo: プレースホルダと Git ref 規則の検証・等価性・不変性", () => {
    assert.equal(
      new BranchPatternVo("feature/issue-{{ISSUE_NUMBER}}").isValid(),
      true,
    );
    for (const invalid of [
      "",
      "feature/no-placeholder",
      "feature/{{ISSUE_NUMBER}}-{{ISSUE_NUMBER}}",
      "feature/{{ISSUE_NUMBER}}-{{OTHER}}",
      "feature/bad..{{ISSUE_NUMBER}}",
      "feature/space {{ISSUE_NUMBER}}",
      "feature/semi;{{ISSUE_NUMBER}}",
      "-leading-dash-{{ISSUE_NUMBER}}",
    ]) {
      assert.equal(new BranchPatternVo(invalid).isValid(), false, invalid);
    }

    const a = BranchPatternsVo.fromPlain(VALID_BRANCHES);
    const b = BranchPatternsVo.fromPlain({ ...VALID_BRANCHES });
    const diff = BranchPatternsVo.fromPlain({
      ...VALID_BRANCHES,
      childIssue: "feature/child-{{ISSUE_NUMBER}}",
    });
    assert.equal(a.isValid(), true);
    assert.equal(a.equals(b), true);
    assert.equal(a.equals(diff), false);
    assert.deepEqual(a.toPlain(), VALID_BRANCHES);
    assert.equal(Object.isFrozen(a.getValue()), true);
    assert.equal(
      BranchPatternsVo.fromPlain({
        ...VALID_BRANCHES,
        issue: "invalid-no-placeholder",
      }).isValid(),
      false,
    );
    assert.equal(
      BranchPatternsVo.fromPlain({
        ...VALID_BRANCHES,
        tag: "feature/tag-without-version",
      }).isValid(),
      false,
    );
    assert.equal(
      BranchPatternsVo.fromPlain({
        projectBase: VALID_BRANCHES.projectBase,
        issue: VALID_BRANCHES.issue,
        childIssue: VALID_BRANCHES.childIssue,
      }).tag.getValue(),
      "feature/tag-{{VERSION}}",
    );
  });

  it("TemplatePathVo / PullRequestTemplateVo / PullRequestTemplatesVo: パストラバーサル拒否・等価性・不変性", () => {
    assert.equal(new TemplatePathVo("").isValid(), true);
    assert.equal(
      new TemplatePathVo(".github/toheros/pr-body.md").isValid(),
      true,
    );
    for (const invalid of [
      "/etc/passwd",
      "\\windows\\path.md",
      "C:\\secret.md",
      "../escape.md",
      "templates/../../secret.md",
      "  untrimmed.md  ",
    ]) {
      assert.equal(new TemplatePathVo(invalid).isValid(), false, invalid);
    }

    const plain = {
      issue: { titleTemplate: "feat: {{ISSUE_TITLE}}", bodyTemplatePath: "" },
      projectIntegration: {
        titleTemplate: "feat(project): {{ISSUE_TITLE}}",
        bodyTemplatePath: "templates/integration.md",
      },
    };
    const a = PullRequestTemplatesVo.fromPlain(plain);
    const b = PullRequestTemplatesVo.fromPlain({
      issue: { ...plain.issue },
      projectIntegration: { ...plain.projectIntegration },
    });
    const diff = PullRequestTemplatesVo.fromPlain({
      ...plain,
      issue: { ...plain.issue, titleTemplate: "fix: {{ISSUE_TITLE}}" },
    });

    assert.equal(a.isValid(), true);
    assert.equal(a.equals(b), true);
    assert.equal(a.equals(diff), false);
    assert.deepEqual(a.toPlain(), plain);
    assert.equal(Object.isFrozen(a.getValue()), true);
    assert.equal(Object.isFrozen(a.issue.getValue()), true);
    assert.equal(
      PullRequestTemplateVo.fromPlain({
        titleTemplate: "  ",
        bodyTemplatePath: "",
      }).isValid(),
      false,
    );
    assert.equal(
      PullRequestTemplateVo.fromPlain({
        titleTemplate: "feat: x",
        bodyTemplatePath: "../bad.md",
      }).isValid(),
      false,
    );
  });

  it("AnthropicConfigVo（Oidc / Models / Efforts / MaxBudgetUsd）: 等価性・不変性・不正値拒否", () => {
    assert.equal(new UsdBudgetVo(0.5).isValid(), true);
    for (const bad of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
      assert.equal(new UsdBudgetVo(bad).isValid(), false, String(bad));
    }

    const plain = {
      oidc: VALID_OIDC,
      models: { ...CLAUDE_DEFAULT_MODELS },
      efforts: { ...makeRoleStrings(""), implementer: "high" },
      maxBudgetUsd: { ...makeRoleBudgets(null), implementer: 2.5 },
    };
    const a = AnthropicConfigVo.fromPlain(plain);
    const b = AnthropicConfigVo.fromPlain({
      oidc: { ...plain.oidc },
      models: { ...plain.models },
      efforts: { ...plain.efforts },
      maxBudgetUsd: { ...plain.maxBudgetUsd },
    });
    const diffBudget = AnthropicConfigVo.fromPlain({
      ...plain,
      maxBudgetUsd: { ...plain.maxBudgetUsd, implementer: null },
    });

    assert.equal(a.isValid(), true);
    assert.equal(a.equals(b), true);
    assert.equal(a.equals(diffBudget), false);
    assert.equal(a.models.implementer.getValue(), "sonnet");
    assert.equal(a.efforts.implementer.getValue(), "high");
    assert.equal(a.maxBudgetUsd.implementer?.getValue(), 2.5);
    assert.equal(a.maxBudgetUsd.prReviser, null);
    assert.deepEqual(a.toPlain(), plain);
    assert.equal(Object.isFrozen(a.getValue()), true);
    assert.equal(Object.isFrozen(a.oidc.getValue()), true);
    assert.equal(Object.isFrozen(a.models.getValue()), true);
    assert.equal(Object.isFrozen(a.efforts.getValue()), true);
    assert.equal(Object.isFrozen(a.maxBudgetUsd.getValue()), true);

    assert.equal(
      AnthropicOidcVo.fromPlain({ ...VALID_OIDC, audience: "  " }).isValid(),
      false,
    );
    assert.equal(
      AnthropicModelsVo.fromPlain({
        ...CLAUDE_DEFAULT_MODELS,
        implementer: "",
      }).isValid(),
      false,
    );
    assert.equal(
      AnthropicEffortsVo.fromPlain({
        ...makeRoleStrings(""),
        prReviser: 1 as unknown as string,
      }).isValid(),
      false,
    );
    assert.equal(
      AnthropicMaxBudgetUsdVo.fromPlain({
        ...makeRoleBudgets(null),
        implementer: 0,
      }).isValid(),
      false,
    );
  });

  it("ConfigLogic.normalizeConfig は Guardrails 以外の全フィールドを有効な VO で生成する", () => {
    const configLogic = createContainer({}).get<IConfigLogic>(
      DI_TYPES.ConfigLogic,
    );
    const cfg = configLogic.normalizeConfig({
      board: { owner: "org", projectNumber: 3 },
      reviewers: ["alice", "bob"],
      loop: {
        enabled: true,
        maxOpenAiBacklogIssues: 2,
        discoverOnPush: false,
        focusAreas: ["core", "src"],
      },
      anthropic: { maxBudgetUsd: { implementer: 1.5 } },
    });

    assert.ok(cfg.aiLabel instanceof LabelName && cfg.aiLabel.isValid());
    assert.ok(cfg.language instanceof TitleVo && cfg.language.isValid());
    assert.ok(
      cfg.issueKeyPrefix instanceof TextVo && cfg.issueKeyPrefix.isValid(),
    );
    assert.ok(cfg.locale instanceof DisplayLocale && cfg.locale.isValid());
    assert.ok(
      cfg.anthropic instanceof AnthropicConfigVo && cfg.anthropic.isValid(),
    );
    assert.ok(cfg.board.owner instanceof TextVo && cfg.board.owner.isValid());
    assert.ok(
      cfg.board.projectNumber instanceof CountVo &&
        cfg.board.projectNumber.getValue() === 3,
    );
    assert.ok(
      cfg.board.fields instanceof BoardFieldsVo && cfg.board.fields.isValid(),
    );
    assert.ok(
      cfg.board.statuses instanceof StatusOptionMapVo &&
        cfg.board.statuses.isValid(),
    );
    assert.equal("nodeVersion" in cfg, false);
    assert.ok(
      cfg.packageManager instanceof TextVo && cfg.packageManager.isValid(),
    );
    assert.ok(cfg.commands instanceof RepoCommandsVo && cfg.commands.isValid());
    assert.ok(
      cfg.reviewers.every((r) => r instanceof ValueObject && r.isValid()),
    );
    assert.ok(cfg.loop.enabled instanceof FlagVo && cfg.loop.enabled.isValid());
    assert.ok(
      cfg.loop.maxOpenAiBacklogIssues instanceof CountVo &&
        cfg.loop.maxOpenAiBacklogIssues.getValue() === 2,
    );
    assert.ok(
      cfg.loop.discoverOnPush instanceof FlagVo &&
        cfg.loop.discoverOnPush.getValue() === false,
    );
    assert.ok(
      cfg.loop.focusAreas.every((a) => a instanceof TextVo && a.isValid()),
    );
    assert.ok(
      cfg.branches instanceof BranchPatternsVo && cfg.branches.isValid(),
    );
    assert.ok(
      cfg.pullRequest instanceof PullRequestTemplatesVo &&
        cfg.pullRequest.isValid(),
    );

    const defaults = configLogic.normalizeConfig({});
    assert.equal(defaults.board.projectNumber, null);
    assert.equal(
      KANBAN_STATUS_VALUES.every((s) =>
        defaults.board.statuses.get(s).isValid(),
      ),
      true,
    );
  });

  it("tracker.provider は trackerProvider へ正規化され、未指定・空・不正値は github になる", () => {
    const configLogic = createContainer({}).get<IConfigLogic>(
      DI_TYPES.ConfigLogic,
    );
    const pick = (tracker: unknown) =>
      configLogic
        .normalizeConfig(tracker === undefined ? {} : { tracker })
        .trackerProvider.getValue();
    assert.equal(pick(undefined), "github");
    assert.equal(pick({}), "github");
    assert.equal(pick({ provider: "" }), "github");
    assert.equal(pick({ provider: "gitlab" }), "github");
    assert.equal(pick({ provider: 1 }), "github");
    assert.equal(pick("jira"), "github");
    assert.equal(pick({ provider: "github" }), "github");
    assert.equal(pick({ provider: "jira" }), "jira");
    assert.equal(
      configLogic
        .normalizeConfig({ issueKeyPrefix: "PROJ-" })
        .issueKeyPrefix.getValue(),
      "PROJ",
    );
  });
});
