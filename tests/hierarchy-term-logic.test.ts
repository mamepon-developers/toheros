import "reflect-metadata";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  KanbanStatus,
  RepositoryHierarchyRoleVo,
} from "../core/entities/vo/index.ts";
import { BranchLogic } from "../src/logic/implement/BranchLogic.ts";
import { ConfigLogic } from "../src/logic/implement/ConfigLogic.ts";
import { HierarchyTermLogic } from "../src/logic/implement/HierarchyTermLogic.ts";

describe("HierarchyTermLogic", () => {
  const logic = new HierarchyTermLogic();
  const configLogic = new ConfigLogic(new BranchLogic());

  it("親リポジトリでは ProjectGroup / Project / status:projectgroup を返す", () => {
    const parent = RepositoryHierarchyRoleVo.Parent;
    assert.equal(logic.resolveParentTerm(parent), "ProjectGroup");
    assert.equal(logic.resolveChildTerm(parent), "Project");
    assert.equal(logic.resolveGroupLabel(parent), "status:projectgroup");
    assert.equal(
      logic.resolveGroupStatus(parent).equals(KanbanStatus.ProjectGroup),
      true,
    );
  });

  it("子リポジトリおよび単一リポジトリでは TaskGroup / Task / status:taskgroup を返す", () => {
    const child = RepositoryHierarchyRoleVo.Child;
    assert.equal(logic.resolveParentTerm(child), "TaskGroup");
    assert.equal(logic.resolveChildTerm(child), "Task");
    assert.equal(logic.resolveGroupLabel(child), "status:taskgroup");
    assert.equal(
      logic.resolveGroupStatus(child).equals(KanbanStatus.TaskGroup),
      true,
    );
  });

  it("repositories 設定から parent / child ロールを導出する（未設定・子のみ先行運用は child）", () => {
    const standalone = configLogic.normalizeConfig({});
    assert.equal(
      logic
        .resolveRepositoryRole(standalone.repositories)
        .equals(RepositoryHierarchyRoleVo.Child),
      true,
    );

    const withChildren = configLogic.normalizeConfig({
      repositories: { children: [{ slug: "org/child-repo" }] },
    });
    assert.equal(
      logic
        .resolveRepositoryRole(withChildren.repositories)
        .equals(RepositoryHierarchyRoleVo.Parent),
      true,
    );

    const withParents = configLogic.normalizeConfig({
      repositories: { parents: [{ slug: "org/parent-repo" }] },
    });
    assert.equal(
      logic
        .resolveRepositoryRole(withParents.repositories)
        .equals(RepositoryHierarchyRoleVo.Child),
      true,
    );

    const explicitParent = configLogic.normalizeConfig({
      repositories: { role: "parent" },
    });
    assert.equal(
      logic
        .resolveRepositoryRole(explicitParent.repositories)
        .equals(RepositoryHierarchyRoleVo.Parent),
      true,
    );

    const explicitChild = configLogic.normalizeConfig({
      repositories: {
        role: "child",
        children: [{ slug: "org/sub" }],
      },
    });
    assert.equal(
      logic
        .resolveRepositoryRole(explicitChild.repositories)
        .equals(RepositoryHierarchyRoleVo.Child),
      true,
    );
  });

  it("親リポジトリ／子リポジトリに応じて定型文の呼称と status:* ラベルを置換し Projects は保持する", () => {
    assert.equal(
      logic.localizeParentTerm(
        "🗂️ **TaskGroup タスク分割完了** `status:taskgroup` Projects",
        RepositoryHierarchyRoleVo.Parent,
      ),
      "🗂️ **ProjectGroup タスク分割完了** `status:projectgroup` Projects",
    );
    assert.equal(
      logic.localizeParentTerm(
        "🗂️ **Project タスク分割完了** `status:project` Projects",
        RepositoryHierarchyRoleVo.Child,
      ),
      "🗂️ **TaskGroup タスク分割完了** `status:taskgroup` Projects",
    );
  });
});
