import "reflect-metadata";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { RepositorySlug } from "../core/entities/vo/index.ts";
import { DI_TYPES } from "../src/DITypes.ts";
import { createContainer } from "../src/di.config.ts";
import type { IConfigLogic } from "../src/logic/interfaces/IConfigLogic.ts";

describe("ConfigLogic 親子リポジトリ階層の正規化", () => {
  const logic = createContainer({}).get<IConfigLogic>(DI_TYPES.ConfigLogic);
  const slugs = (l?: readonly { slug: { getValue(): string } }[]) =>
    (l ?? []).map((x) => x.slug.getValue());

  it("未指定・空・不正値では repositories が未設定になる", () => {
    for (const raw of [
      {},
      { repositories: null },
      { repositories: "x" },
      { repositories: { children: "a/b", parents: [] } },
      { repositories: { children: [], parents: [] } },
      { repositories: { children: [1, null, { slug: 3 }] } },
    ]) {
      assert.equal(logic.normalizeConfig(raw).repositories, undefined);
    }
  });

  it("正常な children / parents を多対多で保持する", () => {
    const c = logic.normalizeConfig({
      repositories: {
        children: [{ slug: "org/a" }, { slug: "org/b" }],
        parents: [{ slug: "org/p1" }, { slug: "org/p2" }],
      },
    });
    assert.deepEqual(slugs(c.repositories?.children), ["org/a", "org/b"]);
    assert.deepEqual(slugs(c.repositories?.parents), ["org/p1", "org/p2"]);
  });

  it("owner/name 形式でない slug を除外する", () => {
    const c = logic.normalizeConfig({
      repositories: {
        children: [
          { slug: "bad" },
          { slug: "a/b/c" },
          { slug: "" },
          { slug: "org/ok" },
        ],
      },
    });
    assert.deepEqual(slugs(c.repositories?.children), ["org/ok"]);
  });

  it("同一 slug の重複を 1 件にまとめる", () => {
    const c = logic.normalizeConfig({
      repositories: {
        children: [{ slug: "org/a", role: "first" }, { slug: "org/a" }],
      },
    });
    assert.equal(c.repositories?.children.length, 1);
    assert.equal(c.repositories?.children[0]?.role?.getValue(), "first");
  });

  it("selfRepository 指定時のみ自己参照を除外する", () => {
    const raw = {
      repositories: {
        children: [{ slug: "org/self" }, { slug: "org/a" }],
        parents: [{ slug: "org/self" }],
      },
    };
    const withSelf = logic.normalizeConfig(raw, {
      selfRepository: new RepositorySlug("org/self"),
    });
    assert.deepEqual(slugs(withSelf.repositories?.children), ["org/a"]);
    assert.deepEqual(slugs(withSelf.repositories?.parents), []);
    const without = logic.normalizeConfig(raw);
    assert.deepEqual(slugs(without.repositories?.children), [
      "org/self",
      "org/a",
    ]);
  });

  it("role / description は省略可能で、プロンプト JSON には有効時のみ repositories が含まれる", () => {
    const none = logic.normalizeConfig({});
    assert.equal(
      "repositories" in JSON.parse(logic.buildPromptRepoConfigJson(none)),
      false,
    );
    assert.equal("repositories" in logic.buildPromptConfig(none), false);

    const c = logic.normalizeConfig({
      repositories: {
        children: [
          { slug: "org/a", role: " api ", description: "説明" },
          { slug: "org/b" },
        ],
      },
    });
    const parsed = JSON.parse(logic.buildPromptRepoConfigJson(c));
    assert.deepEqual(parsed.repositories, {
      children: [
        { slug: "org/a", role: "api", description: "説明" },
        { slug: "org/b" },
      ],
      parents: [],
    });
    assert.deepEqual(
      logic.buildPromptConfig(c).repositories,
      parsed.repositories,
    );
  });

  it("repositories.role ('parent' | 'child') と children の有無からロールと統合 PR 既定タイトルを解決する", () => {
    const standalone = logic.normalizeConfig({});
    assert.equal(
      logic.resolveRepositoryRole(standalone.repositories).getValue(),
      "child",
    );
    assert.match(
      standalone.pullRequest.projectIntegration.titleTemplate.getValue(),
      /^TaskGroup #\{\{ISSUE_NUMBER\}\}:/,
    );

    const parentByChildren = logic.normalizeConfig({
      repositories: { children: [{ slug: "org/child" }] },
    });
    assert.equal(
      logic.resolveRepositoryRole(parentByChildren.repositories).getValue(),
      "parent",
    );
    assert.match(
      parentByChildren.pullRequest.projectIntegration.titleTemplate.getValue(),
      /^ProjectGroup #\{\{ISSUE_NUMBER\}\}:/,
    );

    const parentByRole = logic.normalizeConfig({
      repositories: { role: "parent" },
    });
    assert.equal(parentByRole.repositories?.role?.getValue(), "parent");
    assert.equal(
      logic.resolveRepositoryRole(parentByRole.repositories).getValue(),
      "parent",
    );

    const childOnly = logic.normalizeConfig({
      repositories: { role: "child" },
    });
    assert.equal(childOnly.repositories?.role?.getValue(), "child");
    assert.equal(
      logic.resolveRepositoryRole(childOnly.repositories).getValue(),
      "child",
    );
  });
});
