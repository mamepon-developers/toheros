import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { UNTRUSTED_ISSUE_PLACEHOLDER } from "../core/entities/constants/index.ts";
import {
  BodyVo,
  IssueNumber,
  LabelName,
  RepositorySlug,
  TextVo,
} from "../core/entities/vo/index.ts";
import { IssueContextResolver } from "../src/router/implement/shared/IssueContextResolver.ts";

const repo = new RepositorySlug("owner/repo");
const num = new IssueNumber(5);

const make = (opts: { trusted: boolean; needsEvents?: boolean }) => {
  const calls = { getIssue: 0, listEvents: 0, listComments: 0, filter: 0 };
  const rawIssue = {
    issueNumber: num,
    title: new TextVo("T"),
    body: new BodyVo("B"),
    state: undefined,
    labels: [new LabelName("AI")],
    user: null,
  };
  const issueApi = {
    getIssue: async () => {
      calls.getIssue++;
      return rawIssue;
    },
    listEvents: async () => {
      calls.listEvents++;
      return [];
    },
    listComments: async () => {
      calls.listComments++;
      return [{ id: 1 }];
    },
  };
  const trust = {
    isTrustedActor: async () => opts.trusted,
    filterTrusted: async (_r: unknown, items: unknown[]) => {
      calls.filter++;
      return items;
    },
  };
  const kanban = {
    resolveLatestStatus: () => null,
    needsEventsForDisambiguation: () => opts.needsEvents === true,
  };
  const risk = {
    extractRiskFromLabels: () => ({ impact: null, severity: null }),
  };
  const r = new IssueContextResolver(
    trust as never,
    issueApi as never,
    kanban as never,
    risk as never,
  );
  return { r, calls };
};

const evPayload = () =>
  ({
    issue: {
      issueNumber: num,
      title: new TextVo("T"),
      body: new BodyVo("B"),
      state: null,
      labels: [new LabelName("AI")],
      isPullRequest: false,
      hasParent: null,
      subIssueCount: null,
      authorAssociation: null,
      user: null,
      nodeId: null,
    },
  }) as never;

describe("IssueContextResolver", () => {
  it("未信頼作成者の title / body をプレースホルダーでマスクする", () => {
    const { r } = make({ trusted: true });
    const dto = r.toIssueDto(repo, {
      number: 5,
      title: "x",
      body: "y",
      labels: ["AI"],
      untrusted: true,
    });
    assert.equal(dto.title.getValue(), UNTRUSTED_ISSUE_PLACEHOLDER);
    assert.equal(dto.body.getValue(), UNTRUSTED_ISSUE_PLACEHOLDER);
  });
  it("信頼済みなら本文を保持する", () => {
    const { r } = make({ trusted: true });
    const dto = r.toIssueDto(repo, {
      number: 5,
      title: "x",
      body: "y",
      labels: [],
    });
    assert.equal(dto.title.getValue(), "x");
    assert.equal(dto.body.getValue(), "y");
  });
  it("イベント優先時は API を呼ばない", async () => {
    const { r, calls } = make({ trusted: true });
    const res = await r.resolveTriggerIssue(repo, num, evPayload(), "AI");
    assert.equal(res.fromEvent, true);
    assert.equal(calls.getIssue, 0);
    assert.equal(calls.listEvents, 0);
  });
  it("複数ラベル競合時のみイベント履歴を取得する", async () => {
    const { r, calls } = make({ trusted: true, needsEvents: true });
    await r.resolveTriggerIssue(repo, num, evPayload(), "AI");
    assert.equal(calls.listEvents, 1);
    assert.equal(calls.getIssue, 0);
  });
  it("イベントが無ければ API 取得し未信頼作成者をマスクする", async () => {
    const { r, calls } = make({ trusted: false });
    const res = await r.resolveTriggerIssue(repo, num, null);
    assert.equal(res.fromEvent, false);
    assert.equal(calls.getIssue, 1);
    assert.equal(res.dto.body.getValue(), UNTRUSTED_ISSUE_PLACEHOLDER);
  });
  it("コメントは TrustPolicy 経由でフィルタされる", async () => {
    const { r, calls } = make({ trusted: true });
    await r.fetchTrustedIssueComments(repo, num);
    assert.equal(calls.filter, 1);
  });
});
