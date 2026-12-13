import "reflect-metadata";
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
import { DI_TYPES } from "../src/DITypes.ts";
import { buildBaseContainer } from "../src/di.config.ts";
import { IssueContextResolver } from "../src/router/implement/shared/IssueContextResolver.ts";

const repo = new RepositorySlug("owner/repo");
const num = new IssueNumber(5);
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

const make = (opts: {
  trusted: boolean;
  needsEvents?: boolean;
  fallbackEv?: unknown;
}) => {
  const calls = { getIssue: 0, listEvents: 0, listComments: 0, trusted: 0 };
  const issueApi = {
    getIssue: async () => {
      calls.getIssue++;
      return {
        issueNumber: num,
        title: new TextVo("T"),
        body: new BodyVo("B"),
        labels: [new LabelName("AI")],
        user: null,
      };
    },
    listEvents: async () => {
      calls.listEvents++;
      return [];
    },
    listComments: async () => {
      calls.listComments++;
      throw new Error("listComments must not be called directly");
    },
  };
  const trust = {
    isTrustedActor: async () => opts.trusted,
    listTrustedIssueComments: async () => {
      calls.trusted++;
      return [{ ok: 1 }];
    },
  };
  const r = new IssueContextResolver(
    trust as never,
    { readEventPayload: () => opts.fallbackEv ?? null } as never,
    issueApi as never,
    {
      resolveLatestStatus: () => null,
      needsEventsForDisambiguation: () => opts.needsEvents === true,
    } as never,
    {
      extractRiskFromLabels: () => ({ impact: null, severity: null }),
    } as never,
  );
  return { r, calls };
};

describe("IssueContextResolver", () => {
  it("buildBaseContainer に inSingletonScope で DI 接続されている", () => {
    const c = buildBaseContainer({});
    assert.ok(
      c.get(DI_TYPES.IssueContextResolver) instanceof IssueContextResolver,
    );
    assert.equal(
      c.get(DI_TYPES.IssueContextResolver),
      c.get(DI_TYPES.IssueContextResolver),
    );
  });
  it("未信頼作成者の title / body をプレースホルダーでマスクする", () => {
    const dto = make({ trusted: false }).r.toIssueDto(repo, {
      number: 5,
      title: "x",
      body: "y",
      labels: ["AI"],
      untrusted: true,
    });
    assert.equal(dto.title.getValue(), UNTRUSTED_ISSUE_PLACEHOLDER);
    assert.equal(dto.body.getValue(), UNTRUSTED_ISSUE_PLACEHOLDER);
  });
  it("信頼済み作成者なら title / body を保持する", () => {
    const dto = make({ trusted: true }).r.toIssueDto(repo, {
      number: 5,
      title: "x",
      body: "y",
      labels: [],
    });
    assert.equal(dto.title.getValue(), "x");
    assert.equal(dto.body.getValue(), "y");
  });
  it("イベント優先時は API を呼ばない（ev 省略時は RouterConfigSource 参照）", async () => {
    const { r, calls } = make({ trusted: true, fallbackEv: evPayload() });
    const res = await r.resolveTriggerIssue(repo, num, undefined, "AI");
    assert.equal(res.fromEvent, true);
    assert.deepEqual([calls.getIssue, calls.listEvents], [0, 0]);
  });
  it("複数ラベル競合時のみイベント履歴を取得する", async () => {
    const { r, calls } = make({ trusted: true, needsEvents: true });
    await r.resolveTriggerIssue(repo, num, evPayload(), "AI");
    assert.deepEqual([calls.getIssue, calls.listEvents], [0, 1]);
  });
  it("イベント欠落時は API 取得し未信頼作成者をマスクする", async () => {
    const { r, calls } = make({ trusted: false });
    const res = await r.resolveTriggerIssue(repo, num, null);
    assert.equal(res.fromEvent, false);
    assert.deepEqual([calls.getIssue, calls.listEvents], [1, 1]);
    assert.equal(res.dto.body.getValue(), UNTRUSTED_ISSUE_PLACEHOLDER);
  });
  it("信頼済みコメント取得は ITrustPolicy 経由のみで listComments を直接呼ばない", async () => {
    const { r, calls } = make({ trusted: true });
    assert.equal((await r.fetchTrustedIssueComments(repo, num)).length, 1);
    assert.deepEqual([calls.trusted, calls.listComments], [1, 0]);
  });
});
