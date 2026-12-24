import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import * as coreConstants from "../core/entities/constants/index.ts";
import type {
  AiLoopConfigDto,
  ClientItemStateDto,
  GitHubItemStateDto,
  IssueContextDto,
  ParentProjectHierarchyDto,
  PullRequestContextDto,
  ReviewGateVerdictDto,
} from "../core/entities/dto/index.ts";
import {
  BodyVo,
  BranchName,
  FlagVo,
  IssueNumber,
  ItemStateVo,
  KanbanStatus,
  LabelName,
  PullRequestNumber,
  RepositorySlug,
  RiskImpact,
  RiskSeverity,
  TextVo,
} from "../core/entities/vo/index.ts";
import { BranchLogic } from "../src/logic/implement/BranchLogic.ts";
import { ConfigLogic } from "../src/logic/implement/ConfigLogic.ts";
import { DiffGuardrailLogic } from "../src/logic/implement/DiffGuardrailLogic.ts";

const ROOT = join(import.meta.dirname, "..");
test("core/entities/constants and core/entities/dto do not depend on src/", () => {
  for (const dir of ["constants", "dto"].map((d) =>
    join(ROOT, "core", "entities", d),
  )) {
    for (const file of readdirSync(dir))
      assert.doesNotMatch(
        readFileSync(join(dir, file), "utf8"),
        /from\s+["'][^"']*\/src\//,
        file,
      );
  }
});

test("every core constant is defined and non-empty in core/entities/constants", () => {
  assert.ok(Object.keys(coreConstants).length > 0);
  for (const [name, value] of Object.entries(coreConstants)) {
    assert.notEqual(value, undefined, name);
  }
});

test("core labels and guardrail defaults match expected workflow thresholds (19 labels, 12 files / 400 lines / 3 iterations)", () => {
  assert.equal(Object.keys(coreConstants.LABEL_COLORS).length, 24);
  assert.equal(Object.keys(coreConstants.LABEL_DESCRIPTIONS).length, 24);
  assert.ok(coreConstants.AUTOMATED_SYSTEM_COMMENT_PREFIXES.length > 0);
  const thresholds = (c: typeof coreConstants) => [
    c.DEFAULT_MAX_CHANGED_FILES,
    c.DEFAULT_MAX_CHANGED_LINES,
    c.DEFAULT_MAX_REVIEW_ITERATIONS,
  ];
  assert.deepEqual(thresholds(coreConstants), [12, 400, 3]);
  assert.equal(coreConstants.CLAUDE_MAX_TURNS.IMPLEMENTER, 50);
  assert.equal(coreConstants.CLAUDE_MAX_TURNS.PR_REVISER, 50);
});

test("context and decision DTOs are built from value objects", () => {
  const issue: IssueContextDto = {
    repository: new RepositorySlug("mamepon-developers/toheros"),
    issueNumber: new IssueNumber(155),
    state: ItemStateVo.Open,
    title: new TextVo("constants and DTOs"),
    body: new BodyVo(""),
    labels: [new LabelName("AI"), new LabelName("status:ready")],
    status: KanbanStatus.Ready,
    impact: RiskImpact.Low,
    severity: RiskSeverity.Low,
  };
  const pr: PullRequestContextDto = {
    repository: issue.repository,
    pullRequestNumber: new PullRequestNumber(168),
    linkedIssueNumber: issue.issueNumber,
    headBranch: new BranchName("feature/issue-155"),
    baseBranch: new BranchName("feature/base-issue-152"),
    title: new TextVo("feat"),
    body: new BodyVo(""),
    labels: [
      new LabelName("AI"),
      new LabelName(coreConstants.LABEL_AUTO_RELEASE_ELIGIBLE),
    ],
  };
  const hierarchy: ParentProjectHierarchyDto = {
    parent: {
      ...issue,
      issueNumber: new IssueNumber(152),
      status: KanbanStatus.ProjectGroup,
    },
    subIssues: [issue],
    integrationBranch: pr.baseBranch,
  };
  const verdict: ReviewGateVerdictDto = {
    eligible: new FlagVo(true),
    nextStatus: KanbanStatus.InReview,
    impact: RiskImpact.Low,
    severity: RiskSeverity.Low,
    specAligned: new FlagVo(true),
    hardPassed: new FlagVo(true),
    verdictHeader: new TextVo("ok"),
    nextStepGuide: new TextVo(""),
  };
  assert.ok(
    issue.repository.isValid() && issue.labels.every((l) => l.isValid()),
  );
  assert.ok(pr.headBranch.isValid() && pr.baseBranch.isValid());
  assert.equal(pr.linkedIssueNumber?.getValue(), 155);
  assert.equal(issue.state.getValue(), "open");
  assert.ok(pr.labels.some((l) => l.getValue() === "auto-release:eligible"));
  assert.equal(
    hierarchy.parent.status?.equals(KanbanStatus.ProjectGroup),
    true,
  );
  assert.equal(verdict.nextStatus.getValue(), "inreview");
});

test("AiLoopConfigDto can wrap the caller-repo starter config with VO-typed fields", () => {
  const raw = JSON.parse(
    readFileSync(
      join(
        ROOT,
        "templates",
        "caller-repo",
        "child",
        ".github",
        "toheros.config.json",
      ),
      "utf8",
    ),
  ) as Record<string, unknown>;
  const config: AiLoopConfigDto = new ConfigLogic(
    new BranchLogic(),
  ).normalizeConfig(raw);
  assert.equal(config.aiLabel.isValid(), true);
  assert.equal(config.language.isValid(), true);
  assert.equal(config.board.fields.isValid(), true);
  assert.equal(config.board.statuses.isValid(), true);
  assert.equal(config.commands.isValid(), true);
  assert.equal(config.branches.isValid(), true);
  assert.equal(config.pullRequest.isValid(), true);
  assert.equal(config.anthropic.isValid(), true);
  assert.equal(
    config.branches.issue.getValue(),
    coreConstants.DEFAULT_ISSUE_BRANCH_PATTERN,
  );
  assert.equal(
    config.pullRequest.issue.titleTemplate.getValue(),
    coreConstants.DEFAULT_ISSUE_PR_TITLE_TEMPLATE,
  );
});

test("ClientItemStateDto is exported from core/entities/dto and compatible with deprecated GitHubItemStateDto", () => {
  const openClientState: ClientItemStateDto = ItemStateVo.Open;
  const closedLegacyState: GitHubItemStateDto = ItemStateVo.Closed;
  const asLegacy: GitHubItemStateDto = openClientState;
  const asClient: ClientItemStateDto = closedLegacyState;
  assert.equal(asLegacy.getValue(), "open");
  assert.equal(asClient.getValue(), "closed");

  const clientDtoSrc = readFileSync(
    join(ROOT, "core", "entities", "dto", "ClientDto.ts"),
    "utf8",
  );
  const workflowContextDtoSrc = readFileSync(
    join(ROOT, "core", "entities", "dto", "WorkflowContextDto.ts"),
    "utf8",
  );
  assert.match(clientDtoSrc, /export\s+type\s+ClientItemStateDto\b/);
  assert.match(
    workflowContextDtoSrc,
    /@deprecated[\s\S]*export\s+type\s+GitHubItemStateDto\s*=\s*ClientItemStateDto/,
  );

  const collectTsFiles = (dir: string): string[] =>
    readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
      const fullPath = join(dir, entry.name);
      if (entry.isDirectory()) return collectTsFiles(fullPath);
      return entry.name.endsWith(".ts") ? [fullPath] : [];
    });

  for (const file of collectTsFiles(join(ROOT, "src"))) {
    assert.doesNotMatch(
      readFileSync(file, "utf8"),
      /\bGitHubItemStateDto\b/,
      file,
    );
  }
});

test("設定ファイルの既定パスは .github/toheros.json で、旧パスが LEGACY_CONFIG_PATH に定義されている", () => {
  assert.equal(coreConstants.DEFAULT_CONFIG_PATH, ".github/toheros.json");
  assert.equal(coreConstants.LEGACY_CONFIG_PATH, ".github/ai-loop.config.json");
});

test("IssueContextDto / PullRequestContextDto の title と body は VO で保持される", () => {
  const issue: IssueContextDto = {
    repository: new RepositorySlug("mamepon-developers/toheros"),
    issueNumber: new IssueNumber(590),
    state: ItemStateVo.Open,
    title: new TextVo("VO 化"),
    body: new BodyVo(""),
    labels: [],
    status: null,
    impact: null,
    severity: null,
  };
  assert.ok(issue.title instanceof TextVo);
  assert.ok(issue.body instanceof BodyVo);
  assert.equal(issue.title.getValue(), "VO 化");
  assert.equal(issue.body.getValue(), "");
  assert.ok(issue.body.isValid());
});

test("WorkflowDecisionDto: DiffGuardrailLogic.evaluate は VO で構成された結果を返す (#591)", () => {
  const res = new DiffGuardrailLogic().evaluate({
    numstatOutput: "1\t1\t.github/a.yml",
    guardrails: { protectedGlobs: [new TextVo(".github/**")] },
  });
  assert.ok(res.passed instanceof FlagVo);
  assert.equal(res.passed.getValue(), false);
  assert.equal(res.changedFilesCount.getValue(), 1);
  assert.equal(res.totalLinesChanged.getValue(), 2);
  assert.ok(res.changedFiles.every((f) => f instanceof TextVo));
  assert.ok(res.violations.every((v) => v instanceof TextVo));
});

test("ConfigLogic.normalizeGuardrails: riskFloors の正規化 (#1051)", () => {
  const cfg = new ConfigLogic(new BranchLogic());
  const before = cfg.normalizeGuardrails({});
  assert.deepEqual(before.riskFloors, []);
  assert.deepEqual(cfg.normalizeGuardrails({ riskFloors: [] }).riskFloors, []);
  assert.deepEqual(cfg.normalizeGuardrails({ riskFloors: "x" }).riskFloors, []);
  assert.equal(before.maxReviewIterations.getValue(), 3);

  const g = cfg.normalizeGuardrails({
    riskFloors: [
      { globs: ["src/a/**"], impact: "High", severity: "Medium" },
      { globs: [], impact: "High", severity: "High" },
      { globs: [1, null, " "], impact: "High", severity: "High" },
      "bad",
      { globs: ["b/**", 3], impact: "x", severity: undefined },
      { globs: ["c/**"], impact: "Medium" },
    ],
  });
  assert.deepEqual(
    g.riskFloors.map((f) => f.toPlain()),
    [
      { globs: ["src/a/**"], impact: "High", severity: "Medium" },
      { globs: ["b/**"], impact: "High", severity: "Low" },
      { globs: ["c/**"], impact: "Medium", severity: "Low" },
    ],
  );
  assert.ok(g.riskFloors.every((f) => f.isValid()));
});

test("ConfigLogic.normalizeGuardrails: riskFloors の大小文字・不正値・警告 (#1082)", () => {
  const cfg = new ConfigLogic(new BranchLogic());
  const raw = {
    guardrails: {
      riskFloors: [
        { globs: ["a/**"], impact: "high", severity: " MEDIUM " },
        { globs: ["b/**"], impact: "hgih", severity: 1 },
        { globs: ["c/**"], impact: null },
        { globs: ["d/**"], impact: "High" },
        { globs: [], impact: "x" },
      ],
    },
  };
  const g = cfg.normalizeGuardrails(raw.guardrails);
  assert.deepEqual(
    g.riskFloors.map((f) => f.toPlain()),
    [
      { globs: ["a/**"], impact: "High", severity: "Medium" },
      { globs: ["b/**"], impact: "High", severity: "High" },
      { globs: ["c/**"], impact: "High", severity: "Low" },
      { globs: ["d/**"], impact: "High", severity: "Low" },
    ],
  );
  const w = cfg.collectRiskFloorWarnings(raw);
  assert.equal(w.length, 3);
  assert.ok(w[0]?.includes("riskFloors[1].impact"));
  assert.ok(w[1]?.includes("riskFloors[1].severity"));
  assert.ok(w[2]?.includes("riskFloors[2].impact"));
  assert.deepEqual(
    cfg.collectRiskFloorWarnings({
      guardrails: {
        riskFloors: [
          { globs: ["a/**"], impact: "High" },
          { globs: ["b/**"], severity: "low" },
        ],
      },
    }),
    [],
  );
});
