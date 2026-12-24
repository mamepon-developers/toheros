import "reflect-metadata";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, it } from "node:test";
import ts from "typescript";
import type {
  IssueContextDto,
  PullRequestContextDto,
} from "../core/entities/dto/index.ts";
import { ShellExecutor } from "../core/entities/utility/index.ts";
import * as vo from "../core/entities/vo/index.ts";
import { DI_TYPES } from "../src/DITypes.ts";
import { createContainer } from "../src/di.config.ts";
import type { IPromoteReleaseHandler } from "../src/handler/interfaces/IPromoteReleaseHandler.ts";
import type { IRevisePrHandler } from "../src/handler/interfaces/IRevisePrHandler.ts";
import type { IConfigLogic } from "../src/logic/interfaces/IConfigLogic.ts";
import { makeTestPatch } from "./helpers/implementFlow.ts";
import { createPromoteReleaseContext } from "./helpers/mocks.ts";
import { runRevisePrFlow } from "./helpers/revisePrFlow.ts";
import { runPromoteFlow } from "./promote-flow-helper.ts";

const ROOT = resolve(import.meta.dirname, "..");
const REPO = new vo.RepositorySlug("mamepon-developers/toheros");
const noop = async () => {};

function buildReleaseHarness(
  opts: {
    cleanStatus?: boolean;
    failDirectMerge?: boolean;
    failRebaseConflict?: string;
  } = {},
) {
  const c = createContainer({}),
    comments: Array<{ num: number; body: string }> = [],
    vars: Record<string, unknown>[] = [],
    bind = (t: symbol, v: unknown) => {
      c.rebind(t).toConstantValue(v);
      if (t === DI_TYPES.ClientLabelApi)
        c.rebind(DI_TYPES.ClientPullRequestLabelApi).toConstantValue(v);
    };
  bind(DI_TYPES.KanbanPresenter, {
    ensureLabel: noop,
    syncIssueLabels: noop,
    syncIssueKanban: noop,
  });
  bind(DI_TYPES.ClientLabelApi, {
    addLabels: noop,
    listLabels: async () => [],
    removeLabel: noop,
    setLabels: noop,
  });
  bind(DI_TYPES.ClientIssueApi, {
    updateBody: noop,
    close: noop,
    createComment: async (_r: unknown, i: vo.IssueNumber, body: string) =>
      void comments.push({ num: i.getValue(), body }),
  });
  bind(DI_TYPES.ClientPullRequestApi, {
    findOpenByHead: async () => null,
    createComment: async (_r: unknown, p: vo.PullRequestNumber, body: string) =>
      void comments.push({ num: p.getValue(), body }),
    requestReviewers: noop,
    replyToReviewComment: noop,
    squashMerge: async () => {
      if (opts.failDirectMerge) throw new Error("direct merge failed");
    },
  });
  bind(DI_TYPES.ClaudeRepository, {
    extractJson: <T>(s: string) => JSON.parse(s) as T,
    runJson: async (inp: {
      variables?: { toPlain(): Record<string, string> };
    }) => {
      vars.push(inp.variables?.toPlain() ?? {});
      return { summary: "Updated edge case", replies: [] };
    },
    runAgent: async (inp: {
      variables?: { toPlain(): Record<string, string> };
    }) => {
      vars.push(inp.variables?.toPlain() ?? {});
    },
  });
  bind(
    DI_TYPES.ShellExecutor,
    new ShellExecutor({
      runFn: (cmd) => {
        if (
          opts.failRebaseConflict &&
          cmd.startsWith("git rebase ") &&
          !cmd.includes("--abort")
        )
          throw new Error("conflict");
      },
      captureFn: (cmd) => {
        if (cmd.includes("--diff-filter=U"))
          return opts.failRebaseConflict ?? "";
        if (cmd.includes("status --porcelain"))
          return opts.cleanStatus ? "" : "M src/a.ts";
        if (cmd.includes("diff --binary"))
          return opts.cleanStatus ? "" : makeTestPatch("src/a.ts");
        if (cmd.includes("--numstat")) return "2\t1\tsrc/a.ts";
        if (cmd.includes("rev-parse")) return "a".repeat(40);
        return "";
      },
    }),
  );
  return {
    comments,
    vars,
    cfg: c.get<IConfigLogic>(DI_TYPES.ConfigLogic),
    revise: c.get<IRevisePrHandler>(DI_TYPES.RevisePrHandler),
    promote: c.get<IPromoteReleaseHandler>(DI_TYPES.PromoteReleaseHandler),
  };
}

describe("RevisePr & PromoteRelease i18n and handler Japanese literal scan (#313)", () => {
  const dev = new vo.BranchName("develop");
  const lbl = (s: string) => new vo.LabelName(s);
  const issue: IssueContextDto = {
    repository: REPO,
    issueNumber: new vo.IssueNumber(313),
    state: vo.ItemStateVo.Open,
    title: new vo.TextVo("Release i18n"),
    body: new vo.BodyVo(""),
    labels: [lbl("AI"), lbl("status:inreview")],
    status: vo.KanbanStatus.InReview,
    impact: vo.RiskImpact.Low,
    severity: vo.RiskSeverity.Low,
  };
  const pr: PullRequestContextDto = {
    repository: REPO,
    pullRequestNumber: new vo.PullRequestNumber(413),
    linkedIssueNumber: issue.issueNumber,
    headBranch: new vo.BranchName("feature/issue-313"),
    baseBranch: dev,
    title: new vo.TextVo("feat: release i18n"),
    body: new vo.BodyVo("Refs #313"),
    labels: [lbl("AI"), lbl("auto-release:eligible")],
  };

  it("localizes RevisePr hold, fallback variables, pushed comment, summary, and error comment in English", async () => {
    const h = buildReleaseHarness();
    const enCfg = h.cfg.normalizeConfig({ language: "English" });
    const rev = (id: number, body = "Please fix") => ({
      id: new vo.CountVo(id),
      state: vo.PullRequestReviewStateVo.ChangesRequested,
      body: new vo.BodyVo(body),
      submittedAt: null,
      htmlUrl: null,
      authorAssociation: null,
      user: vo.ClientActorVo.fromPlain({ login: "alice" }),
    });

    await runRevisePrFlow(h.revise, {
      pullRequest: pr,
      linkedIssue: issue,
      prState: vo.ItemStateVo.Open,
      reviews: [rev(1), rev(2), rev(3), rev(4)],
      inlineComments: [],
      config: enCfg,
    });
    assert.match(h.comments[0].body, /Held automatic revision for PR #413/);
    assert.match(
      h.comments[0].body,
      /Automatic revision limit \(3\) exceeded/i,
    );

    const hOk = buildReleaseHarness();
    const okRes = await runRevisePrFlow(hOk.revise, {
      pullRequest: pr,
      linkedIssue: issue,
      prState: vo.ItemStateVo.Open,
      reviews: [rev(1)],
      inlineComments: [],
      config: enCfg,
    });
    assert.equal(okRes.success && okRes.data?.outcome.getValue(), "revised");
    assert.equal(hOk.vars[0]?.ISSUE_BODY, "(no linked Issue body)");
    assert.match(hOk.comments[0].body, /### Revision Summary/);
    assert.match(hOk.comments[1].body, /PR #413 pushed with review fixes/);

    const hErr = buildReleaseHarness({ cleanStatus: true });
    const errRes = await runRevisePrFlow(hErr.revise, {
      pullRequest: pr,
      linkedIssue: issue,
      prState: vo.ItemStateVo.Open,
      reviews: [rev(1)],
      inlineComments: [],
      config: enCfg,
      runUrl: new vo.TextVo("https://e/run/413"),
    });
    assert.equal(errRes.success, false);
    assert.match(
      hErr.comments[0].body,
      /An issue occurred while revising PR #413[\s\S]*https:\/\/e\/run\/413/i,
    );
  });

  it("localizes PromoteRelease hold reasons and auto-rebase merge comment in English", async () => {
    const hDirectFail = buildReleaseHarness({ failDirectMerge: true });
    const enCfg = hDirectFail.cfg.normalizeConfig({ language: "English" });
    const noRebaseCfg = {
      ...enCfg,
      guardrails: {
        ...enCfg.guardrails,
        autoRebaseOnConflict: new vo.FlagVo(false),
      },
    };
    await runPromoteFlow(
      hDirectFail.promote,
      createPromoteReleaseContext({
        pullRequest: pr,
        linkedIssue: issue,
        prState: vo.ItemStateVo.Open,
        mergeable: true,
        defaultBranch: dev,
        config: noRebaseCfg,
      }),
    );
    assert.match(
      hDirectFail.comments[0].body,
      /Held auto-merge for PR #413[\s\S]*Direct merge failed and automatic rebase is disabled/,
    );

    const hProt = buildReleaseHarness({
      failRebaseConflict: ".github/workflows/ci.yml",
    });
    await runPromoteFlow(
      hProt.promote,
      createPromoteReleaseContext({
        pullRequest: pr,
        linkedIssue: issue,
        prState: vo.ItemStateVo.Open,
        mergeable: false,
        defaultBranch: dev,
        hasAnthropicAuth: true,
        config: enCfg,
      }),
    );
    assert.match(hProt.comments[0].body, /Conflict in protected path/);

    const hRebased = buildReleaseHarness();
    const merged = await runPromoteFlow(
      hRebased.promote,
      createPromoteReleaseContext({
        pullRequest: pr,
        linkedIssue: issue,
        prState: vo.ItemStateVo.Open,
        mergeable: false,
        defaultBranch: dev,
        config: enCfg,
      }),
    );
    // 非 artifact 経路の Apply は拒否されるため、自動 rebase マージはせず Wait 退避する。
    assert.equal(
      merged.success && merged.data?.outcome.getValue(),
      "escalated_wait",
    );
    assert.doesNotMatch(
      hRebased.comments.map((c) => c.body).join("\n"),
      /was automatically rebased onto the latest/i,
    );
  });

  it("ensures no non-comment Japanese literals remain in src/handler/implement/*.ts", () => {
    const dir = join(ROOT, "src", "handler", "implement");
    const files = readdirSync(dir)
      .filter((f) => f.endsWith(".ts"))
      .sort();
    assert.ok(files.length > 0);
    const jaPattern = /[\u3040-\u30ff\u3400-\u9fff]/;

    for (const file of files) {
      const source = readFileSync(join(dir, file), "utf8");
      const sf = ts.createSourceFile(
        file,
        source,
        ts.ScriptTarget.Latest,
        true,
      );
      const visit = (node: ts.Node): void => {
        if (
          ts.isStringLiteralLike(node) ||
          ts.isTemplateHead(node) ||
          ts.isTemplateMiddle(node) ||
          ts.isTemplateTail(node) ||
          ts.isRegularExpressionLiteral(node) ||
          ts.isIdentifier(node)
        ) {
          assert.equal(
            jaPattern.test(node.text),
            false,
            `Unexpected non-comment Japanese literal in ${file}: ${node.text}`,
          );
        }
        ts.forEachChild(node, visit);
      };
      visit(sf);
    }
  });
});
