import "reflect-metadata";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  BranchName,
  LabelName,
  RepositorySlug,
  TagBranchPatternVo,
} from "../core/entities/vo/index.ts";
import { DI_TYPES } from "../src/DITypes.ts";
import { createContainer } from "../src/di.config.ts";
import { resolveTagBaseBranch } from "../src/handler/implement/TagBaseBranchResolver.ts";
import type { IVersionLogic } from "../src/logic/interfaces/IVersionLogic.ts";
import type { IPullRequestPresenter } from "../src/presenter/interfaces/IPullRequestPresenter.ts";

const versionLogic = createContainer({}).get<IVersionLogic>(
  DI_TYPES.VersionLogic,
);
const repository = new RepositorySlug("o/r");
const develop = new BranchName("develop");
const pattern = new TagBranchPatternVo("feature/tag-{{VERSION}}");

const makePresenter = (tags: string[], existing: string[]) => {
  const created: string[] = [];
  const presenter = {
    listTags: async () => tags,
    remoteBranchExists: async (_r: RepositorySlug, b: BranchName) =>
      existing.includes(b.getValue()),
    createRemoteBranchFromBase: async (
      _r: RepositorySlug,
      b: BranchName,
      base: BranchName,
    ) => {
      created.push(`${b.getValue()}<-${base.getValue()}`);
      return { created: true };
    },
  } as unknown as IPullRequestPresenter;
  return { presenter, created };
};

describe("resolveTagBaseBranch", () => {
  it("未存在の tag ブランチは develop から作成され、未指定は minor になる", async () => {
    const { presenter, created } = makePresenter(["v1.2.3"], []);
    const r = await resolveTagBaseBranch({
      versionLogic,
      prPresenter: presenter,
      repository,
      labels: [],
      defaultBranch: develop,
      tagPattern: pattern,
    });
    assert.equal(r?.baseBranch.getValue(), "feature/tag-1.3.0");
    assert.deepEqual(created, ["feature/tag-1.3.0<-develop"]);
  });

  it("既存の未リリース tag ブランチは新規作成せず再利用する", async () => {
    const { presenter, created } = makePresenter(
      ["v1.2.3"],
      ["feature/tag-1.3.0"],
    );
    const r = await resolveTagBaseBranch({
      versionLogic,
      prPresenter: presenter,
      repository,
      labels: [],
      defaultBranch: develop,
      tagPattern: pattern,
    });
    assert.equal(r?.baseBranch.getValue(), "feature/tag-1.3.0");
    assert.deepEqual(created, []);
  });

  it("version:major ラベルと、リリース済みバージョンの繰り上げを反映する", async () => {
    const { presenter, created } = makePresenter(["v1.2.3", "v2.0.0"], []);
    const r = await resolveTagBaseBranch({
      versionLogic,
      prPresenter: presenter,
      repository,
      labels: [new LabelName("version:major")],
      defaultBranch: develop,
      tagPattern: pattern,
    });
    assert.equal(r?.baseBranch.getValue(), "feature/tag-3.0.0");
    assert.deepEqual(created, ["feature/tag-3.0.0<-develop"]);
  });

  it("VersionLogic 未バインドの場合は null（従来の defaultBranch 挙動）を返す", async () => {
    const { presenter, created } = makePresenter([], []);
    const r = await resolveTagBaseBranch({
      prPresenter: presenter,
      repository,
      labels: [],
      defaultBranch: develop,
    });
    assert.equal(r, null);
    assert.deepEqual(created, []);
  });
});
