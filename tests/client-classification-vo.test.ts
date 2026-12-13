import "reflect-metadata";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import * as constants from "../core/entities/constants/index.ts";
import type { IGitHubHttpClient } from "../core/entities/utility/index.ts";
import * as vo from "../core/entities/vo/index.ts";
import { GitHubPullRequestApi } from "../src/client/implement/GitHubPullRequestApi.ts";

describe("GitHub / トラッカー区分値 VO 単体テスト (#644)", () => {
  it("AuthorAssociationVo: 正常値・大文字小文字正規化・未知値フォールバック・isTrusted", () => {
    for (const v of vo.AUTHOR_ASSOCIATION_VALUES) {
      const parsed = vo.AuthorAssociationVo.from(` ${v.toLowerCase()} `);
      assert.equal(parsed.isValid() && parsed.toString() === v, true);
      const shouldTrust = ["OWNER", "MEMBER", "COLLABORATOR"].includes(v);
      assert.equal(parsed.isTrusted(), shouldTrust, v);
    }
    assert.equal(vo.AuthorAssociationVo.from("OUTSIDE").getValue(), "UNKNOWN");
    assert.equal(vo.AuthorAssociationVo.from("").getValue(), "UNKNOWN");
    assert.equal(vo.AuthorAssociationVo.fromNullable(null), null);
    assert.equal(vo.AuthorAssociationVo.fromNullable(undefined), null);
    assert.equal(
      new vo.AuthorAssociationVo("BAD" as unknown as "OWNER").isValid(),
      false,
    );
  });

  it("CollaboratorPermissionVo: 正常値・未知値・isTrusted と getCollaboratorPermission 変換", async () => {
    for (const v of vo.COLLABORATOR_PERMISSION_VALUES) {
      const parsed = vo.CollaboratorPermissionVo.from(` ${v.toUpperCase()} `);
      assert.equal(parsed.getValue(), v);
      const shouldTrust = ["admin", "maintain", "write"].includes(v);
      assert.equal(parsed.isTrusted(), shouldTrust, v);
    }
    assert.equal(vo.CollaboratorPermissionVo.from("x").getValue(), "unknown");
    assert.equal(vo.CollaboratorPermissionVo.fromNullable(null), null);

    const repo = new vo.RepositorySlug("acme/toheros");
    const makeApi = (rest: IGitHubHttpClient["rest"]) =>
      new GitHubPullRequestApi({ rest, graphql: async <T>() => ({}) as T });
    const okPerm = await makeApi(
      async <T>() => ({ permission: "WRITE" }) as T,
    ).getCollaboratorPermission(repo, "alice");
    assert.equal(okPerm.equals(vo.CollaboratorPermissionVo.Write), true);
    const errPerm = await makeApi(async () => {
      throw new Error("404");
    }).getCollaboratorPermission(repo, "outsider");
    assert.equal(errPerm.equals(vo.CollaboratorPermissionVo.None), true);
  });

  it("PullRequestMergeableStateVo / PullRequestReviewStateVo: 正常値・未知値・ヘルパー", () => {
    for (const v of vo.PULL_REQUEST_MERGEABLE_STATE_VALUES)
      assert.equal(
        vo.PullRequestMergeableStateVo.from(v.toUpperCase()).getValue(),
        v,
      );
    assert.equal(
      vo.PullRequestMergeableStateVo.from("mystery").getValue(),
      "unknown",
    );
    assert.equal(vo.PullRequestMergeableStateVo.Dirty.isDirty(), true);
    assert.equal(vo.PullRequestMergeableStateVo.Dirty.requiresRebase(), true);
    assert.equal(vo.PullRequestMergeableStateVo.Behind.requiresRebase(), true);
    assert.equal(vo.PullRequestMergeableStateVo.Clean.requiresRebase(), false);
    assert.equal(vo.PullRequestMergeableStateVo.fromNullable(null), null);

    for (const v of vo.PULL_REQUEST_REVIEW_STATE_VALUES)
      assert.equal(
        vo.PullRequestReviewStateVo.from(v.toLowerCase()).getValue(),
        v,
      );
    assert.equal(
      vo.PullRequestReviewStateVo.from("unexpected").getValue(),
      "UNKNOWN",
    );
    assert.equal(vo.PullRequestReviewStateVo.fromNullable(undefined), null);
  });

  it("ClientActorTypeVo / ClientActorVo / EventActionVo / IssueEventTypeVo: 正常値・未知値・空白 null 化", () => {
    for (const v of vo.CLIENT_ACTOR_TYPE_VALUES)
      assert.equal(vo.ClientActorTypeVo.from(v.toUpperCase()).getValue(), v);
    assert.equal(vo.ClientActorTypeVo.Bot.isBot(), true);
    assert.equal(vo.ClientActorTypeVo.User.isBot(), false);
    assert.equal(vo.ClientActorTypeVo.from("Custom").getValue(), "Unknown");
    const actor = vo.ClientActorVo.fromPlain({ login: "bot", type: "bot" });
    assert.equal(actor?.type?.equals(vo.ClientActorTypeVo.Bot), true);
    assert.equal(
      new vo.ClientActorVo({
        login: new vo.TextVo("alice"),
        type: "User" as unknown as vo.ClientActorTypeVo,
      }).isValid(),
      false,
    );

    for (const v of vo.EVENT_ACTION_VALUES)
      assert.equal(vo.EventActionVo.from(v.toUpperCase()).getValue(), v);
    assert.equal(vo.EventActionVo.from("custom").getValue(), "unknown");
    assert.equal(vo.EventActionVo.fromNullable("   "), null);

    for (const v of vo.ISSUE_EVENT_TYPE_VALUES)
      assert.equal(vo.IssueEventTypeVo.from(v.toUpperCase()).getValue(), v);
    assert.equal(vo.IssueEventTypeVo.from("pinned").getValue(), "unknown");
    assert.equal(vo.IssueEventTypeVo.fromNullable(""), null);
  });

  it("共通定数が core/entities/constants に一本化され src 内の重複定義が消えている", () => {
    assert.deepEqual(constants.LOCKFILES, [
      "pnpm-lock.yaml",
      "yarn.lock",
      "package-lock.json",
      "npm-shrinkwrap.json",
    ]);
    assert.equal(constants.PACKAGE_MANAGER_LOCKFILES.length, 3);
    assert.deepEqual(constants.TRUSTED_COLLABORATOR_PERMISSIONS, [
      "admin",
      "maintain",
      "write",
    ]);
    assert.equal(constants.QUALITY_GATE_DETAIL_MAX_CHARS, 3000);
    assert.ok(constants.UNTRUSTED_ISSUE_PLACEHOLDER.length > 0);

    const root = join(import.meta.dirname, "..");
    for (const [rel, pattern] of [
      [
        "src/router/implement/WorkflowContextLoader.ts",
        /(?:const|export\s+const)\s+(?:LOCKFILES|TRUSTED_COLLABORATOR_PERMISSIONS|UNTRUSTED_ISSUE_PLACEHOLDER)\b/,
      ],
      ["src/logic/implement/CacheLogic.ts", /const\s+LOCKFILES\b/],
      [
        "src/handler/implement/ImplementHandler.ts",
        /const\s+QUALITY_GATE_DETAIL_MAX_CHARS\b/,
      ],
      [
        "src/handler/implement/ImplementApplyHandler.ts",
        /const\s+QUALITY_GATE_DETAIL_MAX_CHARS\b/,
      ],
    ] as const)
      assert.doesNotMatch(readFileSync(join(root, rel), "utf8"), pattern, rel);
  });
});
