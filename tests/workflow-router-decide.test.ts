import "reflect-metadata";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import type {
  ImplementPrepareDto,
  ImplementStageContextDto,
  IssueContextDto,
  PullRequestContextDto,
  RevisePrContextDto,
  RevisePrPrepareDto,
} from "../core/entities/dto/index.ts";
import { ErrorCode, ok } from "../core/entities/errors/index.ts";
import {
  BodyVo,
  BranchName,
  CountVo,
  FlagVo,
  ImplementPrepareOutcomeVo,
  IssueNumber,
  ItemStateVo,
  KanbanStatus,
  LabelName,
  PullRequestNumber,
  RepositorySlug,
  RevisePrPrepareOutcomeVo,
  RiskImpact,
  RiskSeverity,
  TextVo,
} from "../core/entities/vo/index.ts";
import { DI_TYPES } from "../src/DITypes.ts";
import {
  buildBaseContainer,
  buildDecideContainer,
  DECIDE_STAGES,
  runWorkflowStage,
} from "../src/di.config.ts";
import type {
  DecideOutcome,
  IImplementDecideHandler,
  ImplementDecideOutput,
} from "../src/handler/interfaces/IImplementDecideHandler.ts";
import type {
  IReviseDecideHandler,
  ReviseDecideOutput,
} from "../src/handler/interfaces/IReviseDecideHandler.ts";
import type { IConfigLogic } from "../src/logic/interfaces/IConfigLogic.ts";
import type { IReadmeTranslationLogic } from "../src/logic/interfaces/IReadmeTranslationLogic.ts";
import type { IWorkflowContextLoader } from "../src/router/interfaces/IWorkflowContextLoader.ts";
import {
  type IWorkflowRouter,
  WORKFLOW_STAGES,
} from "../src/router/interfaces/IWorkflowRouter.ts";

const REPO_ROOT = join(import.meta.dirname, "..");
const REPO = new RepositorySlug("mamepon-developers/toheros");
const DEV = new BranchName("develop");

function parseGithubOutput(raw: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of raw.split("\n")) {
    const t = line.trim();
    const eq = t.indexOf("=");
    if (eq > 0) out[t.slice(0, eq)] = t.slice(eq + 1);
  }
  return out;
}

function withOutputFile<T>(
  fn: (
    outputPath: string,
    readOutputs: () => Record<string, string>,
  ) => Promise<T>,
): Promise<T> {
  const dir = mkdtempSync(join(tmpdir(), "router-decide-out-"));
  const outputPath = join(dir, "github-output.txt");
  writeFileSync(outputPath, "", "utf8");
  return fn(outputPath, () =>
    parseGithubOutput(readFileSync(outputPath, "utf8")),
  ).finally(() => rmSync(dir, { recursive: true, force: true }));
}

const makeIssue = (n = 887): IssueContextDto => ({
  repository: REPO,
  issueNumber: new IssueNumber(n),
  state: ItemStateVo.Open,
  title: new TextVo(`Issue #${n}`),
  body: new BodyVo("## 1. 概要\nテスト仕様"),
  labels: ["AI", "status:ready", "impact:low", "severity:low"].map(
    (l) => new LabelName(l),
  ),
  status: KanbanStatus.Ready,
  impact: RiskImpact.Low,
  severity: RiskSeverity.Low,
});

const makePr = (prNum = 910, issueNum = 887): PullRequestContextDto => ({
  repository: REPO,
  pullRequestNumber: new PullRequestNumber(prNum),
  linkedIssueNumber: new IssueNumber(issueNum),
  headBranch: new BranchName(`feature/issue-${issueNum}`),
  baseBranch: DEV,
  title: new TextVo(`PR #${prNum}`),
  body: new BodyVo(`Closes #${issueNum}`),
  labels: [new LabelName("AI")],
});

describe("WorkflowRouter decide stages dispatch & outputs (#887)", () => {
  it("WORKFLOW_STAGES と DECIDE_STAGES に implement-decide / revise-pr-decide が含まれ、buildDecideContainer は書き込み系を束縛しない", () => {
    const stages = WORKFLOW_STAGES as readonly string[];
    for (const stage of DECIDE_STAGES) {
      assert.ok(
        stages.includes(stage),
        `WORKFLOW_STAGES must include ${stage}`,
      );
    }
    const c = buildDecideContainer({});
    assert.equal(c.isBound(DI_TYPES.GitWorkspace), false);
    assert.equal(c.isBound(DI_TYPES.GitPublisher), false);
    assert.ok(c.get<IWorkflowRouter>(DI_TYPES.WorkflowRouter));
  });

  it('run("implement-decide") が IImplementDecideHandler.decide を呼び、proceed と wait の outcome を出力する', async () => {
    for (const expectedOutcome of [
      "proceed",
      "wait",
    ] as const satisfies readonly DecideOutcome[]) {
      await withOutputFile(async (outputPath, readOutputs) => {
        const c = buildDecideContainer({ GITHUB_OUTPUT: outputPath });
        const config = c
          .get<IConfigLogic>(DI_TYPES.ConfigLogic)
          .normalizeConfig({});
        const expectedContext: ImplementStageContextDto = {
          issue: makeIssue(887),
          config,
          defaultBranch: DEV,
          issueComments: [],
        };
        const expectedPrepared = {
          outcome: ImplementPrepareOutcomeVo.Ready,
          lockKey: new TextVo("toheros-mamepon-developers/toheros-issue-887"),
          isProjectBranch: new FlagVo(false),
          currentIssueBody: new BodyVo("## 1. 概要\nテスト仕様"),
          resumeDiff: new TextVo(""),
        } as ImplementPrepareDto;
        const calls: Array<{ context: unknown; prepared: unknown }> = [];

        c.rebind<IWorkflowContextLoader>(
          DI_TYPES.WorkflowContextLoader,
        ).toConstantValue({
          loadImplementDecideInput: async () => ({
            context: expectedContext,
            prepared: expectedPrepared,
          }),
        } as unknown as IWorkflowContextLoader);
        c.rebind<IImplementDecideHandler>(
          DI_TYPES.ImplementDecideHandler,
        ).toConstantValue({
          decide: async (context, prepared) => {
            calls.push({ context, prepared });
            return ok(ErrorCode.Success, {
              outcome: expectedOutcome,
            } as ImplementDecideOutput);
          },
        });

        const res = await c
          .get<IWorkflowRouter>(DI_TYPES.WorkflowRouter)
          .run("implement-decide");
        assert.equal(res.success, true);
        assert.equal(calls.length, 1);
        assert.equal(calls[0]?.context, expectedContext);
        assert.equal(calls[0]?.prepared, expectedPrepared);
        assert.deepEqual(readOutputs(), { outcome: expectedOutcome });
      });
    }
  });

  it('run("revise-pr-decide") が IReviseDecideHandler.decide を呼び、proceed と wait の outcome を出力する', async () => {
    for (const expectedOutcome of [
      "proceed",
      "wait",
    ] as const satisfies readonly DecideOutcome[]) {
      await withOutputFile(async (outputPath, readOutputs) => {
        const c = buildDecideContainer({ GITHUB_OUTPUT: outputPath });
        const config = c
          .get<IConfigLogic>(DI_TYPES.ConfigLogic)
          .normalizeConfig({});
        const expectedContext: RevisePrContextDto = {
          pullRequest: makePr(910, 887),
          prState: ItemStateVo.Open,
          linkedIssue: makeIssue(887),
          config,
          reviews: [],
          inlineComments: [],
        };
        const expectedPrepared = {
          outcome: RevisePrPrepareOutcomeVo.Ready,
          lockKey: new TextVo("toheros-mamepon-developers/toheros-issue-887"),
          iteration: new CountVo(1),
        } as RevisePrPrepareDto;
        const calls: Array<{ context: unknown; prepared: unknown }> = [];

        c.rebind<IWorkflowContextLoader>(
          DI_TYPES.WorkflowContextLoader,
        ).toConstantValue({
          rejectUntrustedReviewTrigger: () => null,
          loadReviseDecideInput: async () => ({
            context: expectedContext,
            prepared: expectedPrepared,
          }),
        } as unknown as IWorkflowContextLoader);
        c.rebind<IReviseDecideHandler>(
          DI_TYPES.ReviseDecideHandler,
        ).toConstantValue({
          decide: async (context, prepared) => {
            calls.push({ context, prepared });
            return ok(ErrorCode.Success, {
              outcome: expectedOutcome,
            } as ReviseDecideOutput);
          },
        });

        const res = await c
          .get<IWorkflowRouter>(DI_TYPES.WorkflowRouter)
          .run("revise-pr-decide");
        assert.equal(res.success, true);
        assert.equal(calls.length, 1);
        assert.equal(calls[0]?.context, expectedContext);
        assert.equal(calls[0]?.prepared, expectedPrepared);
        assert.deepEqual(readOutputs(), { outcome: expectedOutcome });
      });
    }
  });

  it('外部ユーザーのレビュー起動時は run("revise-pr-decide") が Handler を呼ばず skipped_untrusted を出力する', async () => {
    for (const [mode, reason] of [
      [
        "payload",
        'Ignored review by untrusted author "outsider" (author_association=NONE).',
      ],
      [
        "permission",
        'Ignored review by untrusted author "outsider" (permission is below write).',
      ],
    ] as const) {
      await withOutputFile(async (outputPath, readOutputs) => {
        const c = buildDecideContainer({ GITHUB_OUTPUT: outputPath });
        let loaderCalled = false;
        let decideCalled = false;

        c.rebind<IWorkflowContextLoader>(
          DI_TYPES.WorkflowContextLoader,
        ).toConstantValue({
          rejectUntrustedReviewTrigger: () =>
            mode === "payload" ? reason : null,
          loadReviseDecideInput: async () => {
            loaderCalled = true;
            throw new Error(reason);
          },
        } as unknown as IWorkflowContextLoader);
        c.rebind<IReviseDecideHandler>(
          DI_TYPES.ReviseDecideHandler,
        ).toConstantValue({
          decide: async () => {
            decideCalled = true;
            throw new Error("decide must not be called for untrusted trigger");
          },
        });

        const res = await c
          .get<IWorkflowRouter>(DI_TYPES.WorkflowRouter)
          .run("revise-pr-decide");
        assert.equal(res.success, true);
        assert.equal(loaderCalled, mode === "permission");
        assert.equal(decideCalled, false);
        assert.deepEqual(res.data, { outcome: "skipped_untrusted", reason });
        assert.deepEqual(readOutputs(), { outcome: "skipped_untrusted" });
      });
    }
  });

  it("Decide Handler 未バインド時は InternalError を返し、未知ステージでは Unknown workflow stage で失敗する", async () => {
    await withOutputFile(async (outputPath, readOutputs) => {
      const base = buildBaseContainer({ GITHUB_OUTPUT: outputPath });
      base
        .rebind<IWorkflowContextLoader>(DI_TYPES.WorkflowContextLoader)
        .toConstantValue({
          rejectUntrustedReviewTrigger: () => null,
        } as unknown as IWorkflowContextLoader);
      const baseRouter = base.get<IWorkflowRouter>(DI_TYPES.WorkflowRouter);

      for (const stage of DECIDE_STAGES) {
        const unbound = await baseRouter.run(stage);
        assert.equal(unbound.success, false);
        assert.equal(unbound.code, ErrorCode.InternalError);
      }

      const c = buildDecideContainer({ GITHUB_OUTPUT: outputPath });
      const unknownRes = await c
        .get<IWorkflowRouter>(DI_TYPES.WorkflowRouter)
        .run("nonexistent-decide-stage");
      assert.equal(unknownRes.success, false);
      assert.equal(unknownRes.code, ErrorCode.ValidationError);
      assert.match(
        unknownRes.message ?? "",
        /Unknown workflow stage: "nonexistent-decide-stage"/,
      );
      assert.deepEqual(readOutputs(), {});

      const exitCodes: number[] = [];
      const stageRes = await runWorkflowStage(
        "nonexistent-decide-stage" as never,
        {
          container: c,
          logError: () => {},
          exitFn: (code) => exitCodes.push(code),
        },
      );
      assert.equal(stageRes.success, false);
      assert.deepEqual(exitCodes, [1]);
    });
  });

  it("README.md と README.en.md に decide ステージの位置づけ・wait 退避・decision.enabled=false の bypass が記載されている", () => {
    const readmeJa = readFileSync(join(REPO_ROOT, "README.md"), "utf8");
    const readmeEn = readFileSync(join(REPO_ROOT, "README.en.md"), "utf8");
    for (const doc of [readmeJa, readmeEn]) {
      for (const token of [
        "Prepare → Decide → Think → Apply",
        "implement-decide",
        "revise-pr-decide",
        "buildDecideContainer",
        "decision-result.json",
        "bypassed: true",
      ]) {
        assert.ok(doc.includes(token), `README missing "${token}"`);
      }
    }
    const validation = buildBaseContainer({})
      .get<IReadmeTranslationLogic>(DI_TYPES.ReadmeTranslationLogic)
      .validateTranslation(readmeJa, readmeEn);
    assert.equal(validation.ok.getValue(), true);
  });
});
