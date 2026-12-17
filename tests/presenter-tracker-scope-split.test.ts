import "reflect-metadata";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  IssueNumber,
  LabelName,
  PullRequestNumber,
  RepositorySlug,
  TrackerScopeVo,
  VersionBumpVo,
} from "../core/entities/vo/index.ts";
import { IssuePresenter } from "../src/presenter/implement/IssuePresenter.ts";
import { KanbanPresenter } from "../src/presenter/implement/KanbanPresenter.ts";
import { PullRequestPresenter } from "../src/presenter/implement/PullRequestPresenter.ts";

const REPO = new RepositorySlug("code/repo"),
  TICKET = TrackerScopeVo.github("ticket/space");

type Call = { api: string; method: string; target: unknown };

const makeLabelApi = (name: string, calls: Call[]) =>
  new Proxy(
    {},
    {
      get:
        (_t, method: string) =>
        async (target: unknown, ..._rest: unknown[]) => {
          calls.push({ api: name, method, target });
          return method === "listLabels" ? [] : undefined;
        },
    },
  ) as never;

const describeTarget = (t: unknown): string =>
  t instanceof TrackerScopeVo
    ? `scope:${t.getValue()}`
    : `repo:${(t as RepositorySlug).getValue()}`;

describe("チケット操作先とコードリポジトリ操作先の分離", () => {
  it("IssuePresenter は trackerScope 未指定なら repository から導出する", async () => {
    const calls: Call[] = [],
      issueApi = {
        createComment: async (target: unknown) => {
          calls.push({ api: "issue", method: "createComment", target });
        },
      } as never,
      presenter = new IssuePresenter(
        {} as never,
        {} as never,
        issueApi,
        makeLabelApi("label", calls),
      );
    await presenter.postComment(REPO, new IssueNumber(1), "x");
    assert.equal(describeTarget(calls[0]?.target), "scope:code/repo");
  });

  it("IssuePresenter は trackerScope 指定時にチケット側へそれを渡す", async () => {
    const calls: Call[] = [],
      kanban = new KanbanPresenter(
        makeLabelApi("kanbanLabel", calls),
        {} as never,
        {} as never,
      ),
      presenter = new IssuePresenter(
        {} as never,
        kanban,
        {} as never,
        makeLabelApi("label", calls),
      );
    await presenter.addLabels(
      REPO,
      new IssueNumber(1),
      [new LabelName("bug")],
      TICKET,
    );
    assert.ok(calls.length >= 2);
    for (const c of calls)
      assert.equal(describeTarget(c.target), "scope:ticket/space");
  });

  it("PullRequestPresenter の PR ラベル操作は PR 専用経路で RepositorySlug を使う", async () => {
    const calls: Call[] = [],
      prLabel = makeLabelApi("prLabel", calls),
      kanban = new KanbanPresenter(
        makeLabelApi("ticketLabel", calls),
        {} as never,
        {} as never,
        prLabel,
      ),
      presenter = new PullRequestPresenter(
        {} as never,
        {} as never,
        kanban,
        {} as never,
        makeLabelApi("ticketLabel", calls),
        undefined,
        prLabel,
      );
    await presenter.addLabels(REPO, new PullRequestNumber(5), ["x"]);
    await presenter.setAutoReleaseGateLabel(
      REPO,
      new PullRequestNumber(5),
      true,
    );
    await presenter.syncVersionLabel(
      REPO,
      new PullRequestNumber(5),
      VersionBumpVo.fromValue("patch"),
    );
    assert.ok(calls.length > 0);
    for (const c of calls) {
      assert.equal(c.api, "prLabel");
      assert.equal(describeTarget(c.target), "repo:code/repo");
    }
  });

  it("KanbanPresenter はチケット対象のラベルを TrackerScopeVo で操作する", async () => {
    const calls: Call[] = [],
      presenter = new KanbanPresenter(
        makeLabelApi("ticketLabel", calls),
        {} as never,
        {} as never,
        makeLabelApi("prLabel", calls),
      );
    await presenter.ensureLabel(REPO, "bug", { trackerScope: TICKET });
    await presenter.ensureLabel(REPO, "bug");
    assert.equal(describeTarget(calls[0]?.target), "scope:ticket/space");
    assert.equal(describeTarget(calls[1]?.target), "scope:code/repo");
    assert.ok(calls.every((c) => c.api === "ticketLabel"));
  });
});
