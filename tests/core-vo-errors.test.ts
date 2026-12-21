import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import {
  AppError,
  ErrorCode,
  fail,
  ok,
} from "../core/entities/errors/index.ts";
import type {
  KanbanStatusValue,
  Primitive,
  RiskLevelValue,
} from "../core/entities/vo/index.ts";
import {
  BranchName,
  IssueNumber,
  KanbanStatus,
  LabelName,
  PullRequestNumber,
  RepositorySlug,
  RiskImpact,
  RiskSeverity,
} from "../core/entities/vo/index.ts";

test("RepositorySlug validates owner/repo format", () => {
  for (const v of ["owner/repo", "mamepon-developers/toheros", "a/b.c_d-e"]) {
    assert.equal(new RepositorySlug(v).isValid(), true, v);
  }
  for (const v of [
    "",
    "owner",
    "owner/",
    "/repo",
    "owner/repo/extra",
    "own er/repo",
    "-owner/repo",
    "owner/..",
  ]) {
    assert.equal(new RepositorySlug(v).isValid(), false, v);
  }
});

test("IssueNumber and PullRequestNumber accept only positive integers", () => {
  assert.equal(new IssueNumber(1).isValid(), true);
  assert.equal(new PullRequestNumber(167).isValid(), true);
  for (const v of [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
    assert.equal(new IssueNumber(v).isValid(), false, String(v));
    assert.equal(new PullRequestNumber(v).isValid(), false, String(v));
  }
});

test("BranchName accepts valid git branch names", () => {
  for (const v of [
    "main",
    "feature/issue-154",
    "feature/base-issue-152",
    "release/v1.2.3",
  ]) {
    assert.equal(new BranchName(v).isValid(), true, v);
  }
});

test("BranchName rejects whitespace, control, git-forbidden and shell characters", () => {
  const invalid = [
    "",
    "@",
    "HEAD",
    "a b",
    "a\tb",
    "a\x00b",
    "a\x7fb",
    "a~b",
    "a^b",
    "a:b",
    "a?b",
    "a*b",
    "a[b",
    "a\\b",
    "a..b",
    "a@{b",
    "a.lock",
    "a/b.lock/c",
    'a"b',
    "a'b",
    "a`b",
    "a$b",
    "a;b",
    "a&b",
    "a|b",
    "a<b",
    "a>b",
    "/a",
    "a/",
    "a//b",
    "-a",
    "a.",
    ".a",
    "a/.b",
  ];
  for (const v of invalid) {
    assert.equal(new BranchName(v).isValid(), false, JSON.stringify(v));
  }
});

test("LabelName requires non-empty trimmed text", () => {
  assert.equal(new LabelName("AI").isValid(), true);
  assert.equal(new LabelName("status:ready").isValid(), true);
  assert.equal(new LabelName("").isValid(), false);
  assert.equal(new LabelName("   ").isValid(), false);
});

test("KanbanStatus static instances cover ProjectGroup / TaskGroup / Sync and execution statuses and are valid", () => {
  const statics = [
    KanbanStatus.ProjectGroup,
    KanbanStatus.TaskGroup,
    KanbanStatus.Sync,
    KanbanStatus.Backlog,
    KanbanStatus.Ready,
    KanbanStatus.InProgress,
    KanbanStatus.InReview,
    KanbanStatus.Release,
    KanbanStatus.Wait,
    KanbanStatus.Done,
  ];
  assert.deepEqual(
    statics.map((s) => s.getValue()),
    [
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
    ],
  );
  assert.equal(KanbanStatus.ProjectGroup.isGroup(), true);
  assert.equal(KanbanStatus.TaskGroup.isGroup(), true);
  assert.equal(KanbanStatus.Sync.isGroup(), false);
  assert.equal(KanbanStatus.Sync.isSync(), true);
  assert.equal(KanbanStatus.Backlog.isGroup(), false);
  assert.equal(KanbanStatus.Backlog.isSync(), false);
  for (const s of statics) assert.equal(s.isValid(), true);
  assert.equal(
    new KanbanStatus("unknown" as KanbanStatusValue).isValid(),
    false,
  );
});

test("RiskImpact / RiskSeverity validate Low|Medium|High", () => {
  assert.deepEqual(
    [RiskImpact.Low, RiskImpact.Medium, RiskImpact.High].map((v) =>
      v.getValue(),
    ),
    ["Low", "Medium", "High"],
  );
  assert.deepEqual(
    [RiskSeverity.Low, RiskSeverity.Medium, RiskSeverity.High].map((v) =>
      v.getValue(),
    ),
    ["Low", "Medium", "High"],
  );
  assert.equal(RiskImpact.High.isValid(), true);
  assert.equal(new RiskImpact("low" as RiskLevelValue).isValid(), false);
  assert.equal(new RiskSeverity("Critical" as RiskLevelValue).isValid(), false);
});

test("ValueObject.equals compares type and value", () => {
  assert.equal(new IssueNumber(5).equals(new IssueNumber(5)), true);
  assert.equal(new IssueNumber(5).equals(new IssueNumber(6)), false);
  assert.equal(new IssueNumber(5).equals(new PullRequestNumber(5)), false);
  assert.equal(new KanbanStatus("ready").equals(KanbanStatus.Ready), true);
  assert.equal(RiskImpact.Low.equals(RiskSeverity.Low), false);
  assert.equal(new LabelName("AI").equals(null), false);
  assert.equal(new LabelName("AI").equals(undefined), false);
  const primitive: Primitive<IssueNumber> = new IssueNumber(7).getValue();
  assert.equal(primitive, 7);
});

test("LogicResult ok / fail build discriminated results", () => {
  assert.deepEqual(ok(), { success: true, code: ErrorCode.Success });
  assert.deepEqual(ok(ErrorCode.Success, { id: 1 }), {
    success: true,
    code: "SUCCESS",
    data: { id: 1 },
  });
  const failed = fail<number>(ErrorCode.ValidationError, "bad input");
  assert.deepEqual(failed, {
    success: false,
    code: "VALIDATION_ERROR",
    message: "bad input",
  });
  assert.deepEqual(fail(ErrorCode.NotFound), {
    success: false,
    code: "NOT_FOUND",
  });
  if (!failed.success) assert.equal(failed.message, "bad input");
});

test("AppError carries code, message and cause", () => {
  const cause = new Error("root");
  const err = new AppError(
    ErrorCode.ExternalServiceError,
    "GitHub API failed",
    { cause },
  );
  assert.ok(err instanceof Error);
  assert.ok(err instanceof AppError);
  assert.equal(err.name, "AppError");
  assert.equal(err.code, "EXTERNAL_SERVICE_ERROR");
  assert.equal(err.message, "GitHub API failed");
  assert.equal(err.cause, cause);
  assert.equal(new AppError(ErrorCode.InternalError).message, "INTERNAL_ERROR");
});

test("core/ does not import from src/", () => {
  const root = join(import.meta.dirname, "..", "core");
  const files: string[] = [];
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir)) {
      const p = join(dir, entry);
      if (statSync(p).isDirectory()) walk(p);
      else if (p.endsWith(".ts")) files.push(p);
    }
  };
  walk(root);
  assert.ok(files.length >= 7);
  for (const f of files) {
    assert.doesNotMatch(readFileSync(f, "utf8"), /from\s+["'][^"']*\/src\//, f);
  }
});
