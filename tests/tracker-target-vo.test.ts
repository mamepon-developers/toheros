import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { AppError, ErrorCode } from "../core/entities/errors/index.ts";
import {
  IssueKeyVo,
  RepositorySlug,
  TrackerScopeVo,
} from "../core/entities/vo/index.ts";

describe("IssueKeyVo", () => {
  it("#123 を同一リポジトリ参照として parse / format できる", () => {
    const key = IssueKeyVo.parse("#123");
    assert.equal(key.format(), "#123");
    assert.equal(key.isSameRepository(), true);
    assert.equal(key.number, 123);
    assert.equal(key.provider, "github");
    assert.equal(key.repository, undefined);
  });

  it("owner/repo#123 を別リポジトリ参照として parse / format できる", () => {
    const key = IssueKeyVo.parse("owner/repo#123");
    assert.equal(key.format(), "owner/repo#123");
    assert.equal(key.isSameRepository(), false);
    assert.equal(key.repository, "owner/repo");
    assert.equal(key.number, 123);
    assert.equal(key.provider, "github");
  });

  it("PROJ-123 を Jira 書式として parse / format できる", () => {
    const key = IssueKeyVo.parse("PROJ-123");
    assert.equal(key.format(), "PROJ-123");
    assert.equal(key.provider, "jira");
    assert.equal(key.projectKey, "PROJ");
    assert.equal(key.number, 123);
  });

  for (const bad of ["", "#0", "#-1", "owner/#1", "proj-1", "PROJ-0", "#1.5"]) {
    it(`不正な識別子 ${JSON.stringify(bad)} は検証エラーになる`, () => {
      assert.throws(
        () => IssueKeyVo.parse(bad),
        (e: unknown) =>
          e instanceof AppError && e.code === ErrorCode.ValidationError,
      );
      assert.equal(new IssueKeyVo(bad).isValid(), false);
    });
  }

  it("formatNumber は prefix あり／なしで整形する", () => {
    assert.equal(
      IssueKeyVo.formatNumber(7, { issueKeyPrefix: "PROJ" }),
      "PROJ-7",
    );
    assert.equal(IssueKeyVo.formatNumber(7), "#7");
    assert.equal(IssueKeyVo.formatNumber(7, { issueKeyPrefix: "" }), "#7");
    assert.equal(
      IssueKeyVo.formatNumber(7, { repository: "owner/repo" }),
      "owner/repo#7",
    );
    assert.throws(() => IssueKeyVo.formatNumber(0), AppError);
    assert.throws(
      () => IssueKeyVo.formatNumber(1, { issueKeyPrefix: "proj" }),
      AppError,
    );
  });
});

describe("TrackerScopeVo", () => {
  it("GitHub スコープは RepositorySlug に解決できる", () => {
    const scope = TrackerScopeVo.github("owner/repo");
    assert.equal(scope.isValid(), true);
    assert.equal(scope.provider, "github");
    const slug = scope.toRepositorySlug();
    assert.ok(slug instanceof RepositorySlug);
    assert.equal(slug.getValue(), "owner/repo");
  });

  it("Jira スコープを保持でき、RepositorySlug 解決は AppError になる", () => {
    const scope = TrackerScopeVo.jira("PROJ");
    assert.equal(scope.isValid(), true);
    assert.equal(scope.getValue(), "PROJ");
    assert.throws(() => scope.toRepositorySlug(), AppError);
  });

  it("不正値は isValid が false / 解決は AppError になる", () => {
    assert.equal(TrackerScopeVo.github("owner").isValid(), false);
    assert.equal(TrackerScopeVo.jira("proj").isValid(), false);
    assert.throws(() => TrackerScopeVo.github("owner").toRepositorySlug());
  });

  it("equals は provider も比較する", () => {
    assert.equal(
      TrackerScopeVo.jira("PROJ").equals(TrackerScopeVo.jira("PROJ")),
      true,
    );
    assert.equal(
      TrackerScopeVo.jira("ABC").equals(TrackerScopeVo.github("ABC")),
      false,
    );
  });
});

describe("IssueKeyVo issueKeyPrefix ブリッジ", () => {
  it("formatWithPrefix は未指定時 #N、指定時 PREFIX-N を返す", () => {
    assert.equal(IssueKeyVo.formatWithPrefix(12), "#12");
    assert.equal(IssueKeyVo.formatWithPrefix(12, ""), "#12");
    assert.equal(IssueKeyVo.formatWithPrefix(12, "  "), "#12");
    assert.equal(IssueKeyVo.formatWithPrefix(12, " PROJ "), "PROJ-12");
  });

  it("formatWithPrefix の結果は parse で往復できる", () => {
    assert.equal(IssueKeyVo.parse(IssueKeyVo.formatWithPrefix(7)).number, 7);
    assert.equal(
      IssueKeyVo.parse(IssueKeyVo.formatWithPrefix(7, "PROJ")).projectKey,
      "PROJ",
    );
  });

  it("linkedReferencePattern は prefix 有無で抽出対象を切り替える", () => {
    const same = [..."Refs #5".matchAll(IssueKeyVo.linkedReferencePattern())];
    assert.equal(same[0]?.[1], "5");
    const jira = [
      ..."- Closes PROJ-9 title".matchAll(
        IssueKeyVo.linkedReferencePattern("PROJ"),
      ),
    ];
    assert.equal(jira[0]?.[1], "9");
    assert.equal(
      [..."Refs #5".matchAll(IssueKeyVo.linkedReferencePattern("PROJ"))].length,
      0,
    );
  });

  it("owner/repo#N 書式の formatNumber と互換を保つ", () => {
    assert.equal(
      IssueKeyVo.formatNumber(3, { repository: "owner/repo" }),
      "owner/repo#3",
    );
  });
});
