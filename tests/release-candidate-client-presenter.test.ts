import "reflect-metadata";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { IGitHubHttpClient } from "../core/entities/utility/index.ts";
import { TemplateRenderer } from "../core/entities/utility/index.ts";
import {
  BodyVo,
  BranchName,
  LabelName,
  PullRequestNumber,
  RepositorySlug,
  TextVo,
  TitleVo,
  VersionBumpVo,
} from "../core/entities/vo/index.ts";
import { GitHubPullRequestApi } from "../src/client/implement/GitHubPullRequestApi.ts";
import type { IClientLabelApi } from "../src/client/interfaces/IClientLabelApi.ts";
import type { IClientPullRequestApi } from "../src/client/interfaces/IClientPullRequestApi.ts";
import { KanbanPresenter } from "../src/presenter/implement/KanbanPresenter.ts";
import { PullRequestPresenter } from "../src/presenter/implement/PullRequestPresenter.ts";

const repo = new RepositorySlug("org/repo");
const PR = new PullRequestNumber(9);

describe("GitHubPullRequestApi.listTags / update(base)", () => {
  it("listTags は /tags を GET してタグ名のみ返す", async () => {
    const paths: string[] = [];
    const http = {
      async rest<T>(path: string): Promise<T> {
        paths.push(path);
        return [{ name: "v1.0.0" }, { name: "v1.1.0" }, {}] as T;
      },
    } as IGitHubHttpClient;
    const tags = await new GitHubPullRequestApi(http).listTags(repo);
    assert.deepEqual(tags, ["v1.0.0", "v1.1.0"]);
    assert.equal(paths[0], "/repos/org/repo/tags?per_page=100&page=1");
  });

  it("update は baseBranch 指定時のみ base を PATCH する", async () => {
    const bodies: Array<Record<string, unknown>> = [];
    const http = {
      async rest<T>(_p: string, init: RequestInit = {}): Promise<T> {
        bodies.push(JSON.parse(String(init.body)));
        return { number: 9, html_url: "u" } as T;
      },
    } as IGitHubHttpClient;
    const api = new GitHubPullRequestApi(http);
    await api.update(repo, PR, {
      title: new TitleVo("t"),
      body: new BodyVo("b"),
    });
    await api.update(repo, PR, {
      title: new TitleVo("t"),
      body: new BodyVo("b"),
      baseBranch: new BranchName("develop"),
    });
    assert.equal("base" in bodies[0], false);
    assert.equal(bodies[1].base, "develop");
  });
});

const makeLabelApi = (initial: string[]) => {
  const log: string[] = [];
  const api: IClientLabelApi = {
    ensureLabel: async (_r, l) => {
      log.push(`ensure:${String(l)}`);
    },
    addLabels: async (_r, _n, ls) => {
      log.push(`add:${ls.map(String).join(",")}`);
    },
    setLabels: async () => {},
    removeLabel: async (_r, _n, l) => {
      log.push(`remove:${String(l)}`);
    },
    listLabels: async () => initial.map((l) => new LabelName(l)),
  };
  return { api, log };
};

describe("version:* ラベル排他同期", () => {
  it("未作成ラベルを動的作成して付与し、古い version:* を削除する", async () => {
    const { api, log } = makeLabelApi(["version:patch", "AI"]);
    const kanban = new KanbanPresenter(api, {} as never, {} as never);
    await kanban.syncVersionLabel(repo, PR, new VersionBumpVo("major"), {
      target: "pull_request",
    });
    assert.deepEqual(log, [
      "ensure:version:major",
      "add:version:major",
      "remove:version:patch",
    ]);
  });

  it("既に付与済みなら再付与しない", async () => {
    const { api, log } = makeLabelApi(["version:minor"]);
    const kanban = new KanbanPresenter(api, {} as never, {} as never);
    await kanban.syncVersionLabel(repo, PR, new VersionBumpVo("minor"));
    assert.deepEqual(log, []);
  });
});

describe("リリース候補 PR の Presenter", () => {
  const build = (existing: boolean) => {
    const calls: string[] = [];
    const prApi = {
      findOpenByHead: async () =>
        existing ? { pullRequestNumber: PR, htmlUrl: new TextVo("u") } : null,
      update: async (
        _r: unknown,
        _n: unknown,
        input: { baseBranch?: BranchName; body: BodyVo },
      ) => {
        calls.push(`update:${input.baseBranch?.getValue()}`);
        calls.push(input.body.getValue());
        return { pullRequestNumber: PR, htmlUrl: new TextVo("u") };
      },
      create: async () => {
        calls.push("create");
        return {
          created: { getValue: () => true },
          pullRequest: { pullRequestNumber: PR, htmlUrl: new TextVo("u") },
          conflictReason: null,
        };
      },
      requestReviewers: async (
        _r: unknown,
        _n: unknown,
        rs: readonly string[],
      ) => {
        calls.push(`reviewers:${rs.join(",")}`);
      },
    } as unknown as IClientPullRequestApi;
    const kanban = {
      syncVersionLabel: async (_r: unknown, _n: unknown, b: VersionBumpVo) => {
        calls.push(`label:${b.toLabel()}`);
      },
    } as never;
    return {
      calls,
      presenter: new PullRequestPresenter(
        new TemplateRenderer(),
        {} as never,
        kanban,
        prApi,
        {} as never,
      ),
    };
  };
  const input = {
    version: "1.2.0",
    bump: new VersionBumpVo("minor"),
    headBranch: new BranchName("feature/tag-1.2.0"),
    baseBranch: new BranchName("develop"),
    includedPullRequests: [
      { number: 5, title: "b" },
      { number: 2, title: "a" },
    ],
    reviewers: ["alice", "bot[bot]"],
  };

  it("本文に収録 PR 一覧と version ラベルを整形する", () => {
    const { body, title } =
      build(false).presenter.renderReleaseCandidatePr(input);
    assert.ok(body.includes("- Refs #2 a\n- Refs #5 b"));
    assert.ok(body.includes("version:minor"));
    assert.ok(title.includes("1.2.0"));
  });

  it("親子関係があればバージョン → 親 → 子の順にネストする", () => {
    const { body } = build(false).presenter.renderReleaseCandidatePr({
      ...input,
      includedPullRequests: [
        { number: 12, title: "子B", parentNumber: 10 },
        { number: 10, title: "親" },
        { number: 11, title: "子A", parentNumber: 10 },
        { number: 20, title: "孤児", parentNumber: 99 },
        { number: 30, title: "" },
      ],
    });
    assert.ok(
      body.includes(
        "- v1.2.0\n  - Refs #10 親\n    - Refs #11 子A\n    - Refs #12 子B\n  - Refs #20 孤児\n  - Refs #30",
      ),
    );
  });

  it("収録 PR が空なら従来のメッセージを出力する", () => {
    const { body } = build(false).presenter.renderReleaseCandidatePr({
      ...input,
      includedPullRequests: [],
    });
    assert.ok(!body.includes("- v1.2.0\n"));
  });

  it("template 未指定の既定タイトルは release: v<VERSION> になる", () => {
    const { title } = build(false).presenter.renderReleaseCandidatePr({
      ...input,
      version: "3.0.0",
    });
    assert.equal(title, "release: v3.0.0");
  });

  it("titleTemplate が空文字でも既定タイトル release: v<VERSION> になる", () => {
    const { title } = build(false).presenter.renderReleaseCandidatePr({
      ...input,
      version: "3.0.0",
      template: { titleTemplate: "" },
    });
    assert.equal(title, "release: v3.0.0");
  });

  it("未作成なら作成し、レビュアー指定と version ラベル付与を行う", async () => {
    const { calls, presenter } = build(false);
    const res = await presenter.createOrUpdateReleaseCandidatePr(repo, input);
    assert.equal(res.created, true);
    assert.deepEqual(calls, [
      "create",
      "reviewers:alice",
      "label:version:minor",
    ]);
  });

  it("既存なら本文と base を更新する", async () => {
    const { calls, presenter } = build(true);
    const res = await presenter.createOrUpdateReleaseCandidatePr(repo, input);
    assert.equal(res.created, false);
    assert.equal(calls[0], "update:develop");
    assert.ok(calls[1].includes("- Refs #5 b"));
    assert.ok(calls.includes("label:version:minor"));
  });
});
