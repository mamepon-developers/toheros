import "reflect-metadata";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  BranchName,
  LabelName,
  SemVerVo,
  TagBranchPatternVo,
  VersionBumpVo,
} from "../core/entities/vo/index.ts";
import { DI_TYPES } from "../src/DITypes.ts";
import { createContainer } from "../src/di.config.ts";
import type { IVersionLogic } from "../src/logic/interfaces/IVersionLogic.ts";

describe("VersionLogic", () => {
  const container = createContainer({});
  const logic = container.get<IVersionLogic>(DI_TYPES.VersionLogic);

  it("DI コンテナにシングルトンとして登録されている", () => {
    assert.ok(logic);
    assert.equal(logic, container.get<IVersionLogic>(DI_TYPES.VersionLogic));
  });

  it("extractLatestSemVer: タグなしは 0.0.0、v 有無混在・プレリリース・非 SemVer 除外で最新を抽出する", () => {
    assert.deepEqual(
      [
        logic.extractLatestSemVer([]).getValue(),
        logic.extractLatestSemVer(["v1.0.0-rc.1", "2.0.0+b", "x"]).getValue(),
        logic.extractLatestSemVer(["v1.3.1", "1.3.1"]).getValue(),
        logic.extractLatestSemVer(["1.3.1", "v1.3.1"]).getValue(),
        logic
          .extractLatestSemVer(["v1.2.0", "1.3.1", "v2.0.0-beta.1", "nightly"])
          .getValue(),
        logic.extractLatestSemVer(["v1.9.9", "1.10.0"]).getValue(),
      ],
      ["0.0.0", "0.0.0", "1.3.1", "1.3.1", "1.3.1", "1.10.0"],
    );
  });

  it("calculateNextVersion / resolveVersionBump: patch / minor / major / 未指定(minor) で決定論的に算出する", () => {
    assert.deepEqual(
      [
        logic
          .calculateNextVersion(
            new SemVerVo("v1.3.1"),
            new VersionBumpVo("patch"),
          )
          .getValue(),
        logic
          .calculateNextVersion(
            new SemVerVo("v1.3.1"),
            new VersionBumpVo("minor"),
          )
          .getValue(),
        logic
          .calculateNextVersion(
            new SemVerVo("v1.3.1"),
            new VersionBumpVo("major"),
          )
          .getValue(),
        logic.calculateNextVersion(new SemVerVo("v1.3.1")).getValue(),
        logic
          .calculateNextVersion(
            new SemVerVo("0.0.0"),
            logic.resolveVersionBump("version:patch"),
          )
          .getValue(),
        logic
          .resolveVersionBumpFromLabels([
            new LabelName("AI"),
            new LabelName("version:patch"),
          ])
          .getValue(),
        logic
          .resolveVersionBumpFromLabels([
            new LabelName("AI"),
            new LabelName("impact:low"),
          ])
          .getValue(),
      ],
      ["1.3.2", "1.4.0", "2.0.0", "1.4.0", "0.0.1", "patch", "minor"],
    );
  });

  it("resolveTagBranch: 既存の未リリース feature/tag-<x.y.z> があれば再利用し、無ければ新規作成を決定する", () => {
    const reused = logic.resolveTagBranch({
      tags: ["v1.3.1"],
      bump: new VersionBumpVo("minor"),
      existingBranches: [
        new BranchName("develop"),
        new BranchName("feature/tag-1.4.0"),
      ],
    });
    assert.deepEqual(
      [
        reused.action,
        reused.shouldCreate,
        reused.branch.getValue(),
        reused.version.getValue(),
        reused.baseVersion.getValue(),
      ],
      ["reuse", false, "feature/tag-1.4.0", "1.4.0", "1.3.1"],
    );
    const created = logic.resolveTagBranch({
      tags: ["v1.3.1"],
      bump: new VersionBumpVo("patch"),
      existingBranches: [new BranchName("feature/tag-1.4.0")],
    });
    assert.deepEqual(
      [created.action, created.shouldCreate, created.branch.getValue()],
      ["create", true, "feature/tag-1.3.2"],
    );
    const noTags = logic.resolveTagBranch({
      tags: [],
      targetBranchExists: true,
    });
    assert.deepEqual(
      [noTags.action, noTags.branch.getValue()],
      ["reuse", "feature/tag-0.1.0"],
    );
  });

  it("resolveTagBranch: 該当 tag が既に作成済みの場合は同影響度で次バージョンへ繰り上げる", () => {
    const rolled = logic.resolveTagBranch({
      tags: ["v1.3.1", "v1.4.0"],
      bump: new VersionBumpVo("minor"),
      existingBranches: [new BranchName("feature/tag-1.4.0")],
    });
    assert.deepEqual(
      [rolled.action, rolled.shouldCreate, rolled.branch.getValue()],
      ["create", true, "feature/tag-1.5.0"],
    );
    const multi = logic.resolveTagBranch({
      tags: ["v1.3.1", "1.3.2", "v1.3.3"],
      baseVersion: new SemVerVo("1.3.1"),
      bump: new VersionBumpVo("patch"),
      existingBranches: [new BranchName("refs/heads/feature/tag-1.3.4")],
    });
    assert.deepEqual(
      [multi.action, multi.version.getValue(), multi.branch.getValue()],
      ["reuse", "1.3.4", "feature/tag-1.3.4"],
    );
  });

  it("resolveTagBranch: カスタム branches.tag パターンを展開し、{{VERSION}} 欠落パターンは拒否する", () => {
    const custom = logic.resolveTagBranch({
      tags: ["1.3.1"],
      bump: new VersionBumpVo("major"),
      pattern: new TagBranchPatternVo("release/v{{VERSION}}"),
    });
    assert.equal(custom.branch.getValue(), "release/v2.0.0");
    assert.throws(
      () =>
        logic.resolveTagBranch({
          tags: ["1.3.1"],
          pattern: new TagBranchPatternVo("feature/tag"),
        }),
      /Invalid tag branch pattern/,
    );
  });
});
