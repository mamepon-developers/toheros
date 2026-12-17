import "reflect-metadata";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, it } from "node:test";
import type { Container } from "inversify";
import ts from "typescript";
import { ErrorCode } from "../core/entities/errors/index.ts";
import { DI_TYPES } from "../src/DITypes.ts";
import {
  buildApplyContainer,
  buildDecideContainer,
  buildThinkContainer,
  createContainer,
} from "../src/di.config.ts";
import { STAGE_HANDLER_REQUIREMENTS } from "../src/router/implement/StageHandlerRequirements.ts";
import { WorkflowRouter } from "../src/router/implement/WorkflowRouter.ts";
import type { IWorkflowContextLoader } from "../src/router/interfaces/IWorkflowContextLoader.ts";
import {
  WORKFLOW_STAGES,
  type WorkflowStageName,
} from "../src/router/interfaces/IWorkflowRouter.ts";

/** runWorkflowStage と同じ規則でステージ別のコンテナを構築する。 */
const buildContainerFor = (stage: string): Container => {
  if (stage === "implement-decide" || stage === "revise-pr-decide") {
    return buildDecideContainer({});
  }
  if (
    stage === "implement-think" ||
    stage === "revise-pr-think" ||
    stage === "promote-release-think" ||
    stage === "evaluate-gate-think"
  ) {
    return buildThinkContainer({});
  }
  if (
    stage === "implement-apply" ||
    stage === "revise-pr-apply" ||
    stage === "evaluate-gate-apply"
  ) {
    return buildApplyContainer({});
  }
  return createContainer({});
};

describe("StageHandlerRequirements", () => {
  it("WORKFLOW_STAGES の全ステージが対応表に含まれる", () => {
    for (const stage of WORKFLOW_STAGES) {
      assert.ok(
        Object.hasOwn(STAGE_HANDLER_REQUIREMENTS, stage),
        `対応表に未定義のステージ: ${stage}`,
      );
    }
  });

  it("対応表に未知のステージが残っていない", () => {
    const known = new Set<string>(WORKFLOW_STAGES);
    for (const stage of Object.keys(STAGE_HANDLER_REQUIREMENTS)) {
      assert.ok(known.has(stage), `未知のステージ: ${stage}`);
    }
  });

  for (const stage of WORKFLOW_STAGES) {
    it(`${stage}: 必要な Handler を DI コンテナから解決できる`, () => {
      const container = buildContainerFor(stage);
      for (const token of STAGE_HANDLER_REQUIREMENTS[stage]) {
        assert.ok(
          container.isBound(token),
          `${stage}: ${String(token.description)} が未バインド`,
        );
        assert.ok(
          container.get(token),
          `${stage}: ${String(token.description)} を解決できない`,
        );
      }
    });
  }
});

const repoRoot = resolve(import.meta.dirname, "..");
const routerFilePath = join(
  repoRoot,
  "src",
  "router",
  "implement",
  "WorkflowRouter.ts",
);

const collectTsFiles = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory()
      ? collectTsFiles(join(dir, entry.name))
      : entry.name.endsWith(".ts")
        ? [join(dir, entry.name)]
        : [],
  );

/**
 * WorkflowRouter.ts の AST から以下を抽出する:
 * 1. コンストラクタで `@inject(DI_TYPES.*Handler)` 注入されるフィールド名 -> DI シンボル
 * 2. `run()` 内の `switch (stage)` 各 `case` 節で参照される `this.<handlerField>` の DI シンボル集合
 * 3. `case` 節内に残存する `ErrorCode.InternalError` 参照数
 */
function analyzeWorkflowRouterCases(sourceText: string): {
  readonly handlerFieldToToken: ReadonlyMap<string, symbol>;
  readonly caseHandlerTokens: ReadonlyMap<string, readonly symbol[]>;
  readonly internalErrorRefsInCases: number;
} {
  const sf = ts.createSourceFile(
    "WorkflowRouter.ts",
    sourceText,
    ts.ScriptTarget.Latest,
    true,
  );
  const handlerFieldToToken = new Map<string, symbol>();
  const caseHandlerTokens = new Map<string, readonly symbol[]>();
  let internalErrorRefsInCases = 0;

  const findRouterClass = (node: ts.Node): ts.ClassDeclaration | undefined => {
    if (ts.isClassDeclaration(node) && node.name?.text === "WorkflowRouter") {
      return node;
    }
    return ts.forEachChild(node, findRouterClass);
  };

  const routerClass = findRouterClass(sf);
  assert.ok(routerClass, "WorkflowRouter class declaration not found");

  for (const member of routerClass.members) {
    if (ts.isConstructorDeclaration(member)) {
      for (const param of member.parameters) {
        if (!ts.isIdentifier(param.name)) continue;
        const decorators = ts.canHaveDecorators(param)
          ? (ts.getDecorators(param) ?? [])
          : [];
        for (const dec of decorators) {
          if (
            ts.isCallExpression(dec.expression) &&
            ts.isIdentifier(dec.expression.expression) &&
            dec.expression.expression.text === "inject" &&
            dec.expression.arguments.length === 1
          ) {
            const arg = dec.expression.arguments[0];
            if (
              arg &&
              ts.isPropertyAccessExpression(arg) &&
              ts.isIdentifier(arg.expression) &&
              arg.expression.text === "DI_TYPES" &&
              arg.name.text.endsWith("Handler")
            ) {
              const key = arg.name.text as keyof typeof DI_TYPES;
              handlerFieldToToken.set(param.name.text, DI_TYPES[key]);
            }
          }
        }
      }
    }
  }

  for (const member of routerClass.members) {
    if (
      ts.isMethodDeclaration(member) &&
      ts.isIdentifier(member.name) &&
      member.name.text === "run" &&
      member.body
    ) {
      const findSwitch = (node: ts.Node): ts.SwitchStatement | undefined => {
        if (ts.isSwitchStatement(node)) return node;
        return ts.forEachChild(node, findSwitch);
      };
      const switchStmt = findSwitch(member.body);
      assert.ok(switchStmt, "switch (stage) not found in WorkflowRouter.run");

      for (const clause of switchStmt.caseBlock.clauses) {
        if (!ts.isCaseClause(clause)) continue;
        assert.ok(
          ts.isStringLiteral(clause.expression),
          `Non-string case expression in WorkflowRouter.run: ${clause.expression.getText(sf)}`,
        );
        const stageName = clause.expression.text;
        const usedTokens: symbol[] = [];
        const visitCase = (node: ts.Node): void => {
          if (
            ts.isPropertyAccessExpression(node) &&
            node.expression.kind === ts.SyntaxKind.ThisKeyword
          ) {
            const token = handlerFieldToToken.get(node.name.text);
            if (token && !usedTokens.includes(token)) {
              usedTokens.push(token);
            }
          }
          if (
            ts.isPropertyAccessExpression(node) &&
            ts.isIdentifier(node.expression) &&
            node.expression.text === "ErrorCode" &&
            node.name.text === "InternalError"
          ) {
            internalErrorRefsInCases += 1;
          }
          ts.forEachChild(node, visitCase);
        };
        for (const stmt of clause.statements) visitCase(stmt);
        caseHandlerTokens.set(stageName, usedTokens);
      }
    }
  }

  return { handlerFieldToToken, caseHandlerTokens, internalErrorRefsInCases };
}

describe("WorkflowRouter の必須依存化と対応表による起動時検証 (#950)", () => {
  const routerSource = readFileSync(routerFilePath, "utf8");

  it("WorkflowRouter.ts に @optional() が存在せず、各 case 内の個別未設定チェックが除去されている", () => {
    assert.doesNotMatch(routerSource, /@optional\s*\(/);
    assert.doesNotMatch(routerSource, /\boptional\b/);
    const { internalErrorRefsInCases } =
      analyzeWorkflowRouterCases(routerSource);
    assert.equal(internalErrorRefsInCases, 0);
  });

  it("STAGE_HANDLER_REQUIREMENTS と WorkflowRouter.ts の全 case で使用する Handler が一致する", () => {
    const { handlerFieldToToken, caseHandlerTokens } =
      analyzeWorkflowRouterCases(routerSource);
    assert.equal(handlerFieldToToken.size, 14);
    assert.deepEqual(
      [...caseHandlerTokens.keys()].sort(),
      [...Object.keys(STAGE_HANDLER_REQUIREMENTS)].sort(),
    );
    for (const stage of WORKFLOW_STAGES) {
      const actualTokens = caseHandlerTokens.get(stage) ?? [];
      const expectedTokens = STAGE_HANDLER_REQUIREMENTS[stage];
      assert.deepEqual(
        actualTokens.map((t) => t.description),
        expectedTokens.map((t) => t.description),
        `${stage}: case 内の Handler 参照と STAGE_HANDLER_REQUIREMENTS が不一致`,
      );
    }
  });

  it("WorkflowRouter コンストラクタは requiredStages で必要な Handler が欠けている場合に起動時エラーを投げる", () => {
    const c = createContainer({});
    const orderedHandlerTokens = [
      DI_TYPES.SyncKanbanHandler,
      DI_TYPES.ResolveCacheHandler,
      DI_TYPES.DecomposeProjectHandler,
      DI_TYPES.WriteSpecHandler,
      DI_TYPES.ImplementHandler,
      DI_TYPES.EvaluateGateHandler,
      DI_TYPES.RevisePrHandler,
      DI_TYPES.PromoteReleaseHandler,
      DI_TYPES.AutoMergeGate3Handler,
      DI_TYPES.DeployAndDiscoverHandler,
      DI_TYPES.AdvanceParentProjectHandler,
      DI_TYPES.ImplementDecideHandler,
      DI_TYPES.ReviseDecideHandler,
      DI_TYPES.TokenScopeHandler,
    ] as const;

    const makeRouter = (
      missingToken: symbol | null,
      requiredStages: readonly WorkflowStageName[] = WORKFLOW_STAGES,
    ): WorkflowRouter => {
      const getDep = <T>(token: symbol): T =>
        (token === missingToken ? undefined : c.get<T>(token)) as T;
      return new WorkflowRouter(
        c.get(DI_TYPES.WorkflowContextLoader),
        getDep(DI_TYPES.SyncKanbanHandler),
        getDep(DI_TYPES.ResolveCacheHandler),
        getDep(DI_TYPES.DecomposeProjectHandler),
        getDep(DI_TYPES.WriteSpecHandler),
        getDep(DI_TYPES.ImplementHandler),
        getDep(DI_TYPES.EvaluateGateHandler),
        getDep(DI_TYPES.RevisePrHandler),
        getDep(DI_TYPES.PromoteReleaseHandler),
        getDep(DI_TYPES.AutoMergeGate3Handler),
        getDep(DI_TYPES.DeployAndDiscoverHandler),
        c.get(DI_TYPES.ActionOutputPresenter),
        c.get(DI_TYPES.GitWorkspace),
        getDep(DI_TYPES.AdvanceParentProjectHandler),
        c.get(DI_TYPES.ProcessEnv),
        getDep(DI_TYPES.ImplementDecideHandler),
        getDep(DI_TYPES.ReviseDecideHandler),
        getDep(DI_TYPES.TokenScopeHandler),
        requiredStages,
      );
    };

    assert.ok(makeRouter(null));
    for (const token of orderedHandlerTokens) {
      const ifaceName = `I${(token.description ?? "").replace(/^DI\./, "")}`;
      assert.throws(
        () => makeRouter(token),
        new RegExp(`${ifaceName} is not bound in this container`),
      );
    }
  });

  it("run(stage) はステージ起動時に対応表で必要 Handler を検証し、未設定時は Loader を呼ばず InternalError を返す", async () => {
    const c = createContainer({});
    let loaderInvoked = false;
    const rejectingLoader = new Proxy({} as IWorkflowContextLoader, {
      get(_target, prop) {
        return () => {
          loaderInvoked = true;
          throw new Error(`Loader.${String(prop)} must not be called`);
        };
      },
    });

    for (const stage of WORKFLOW_STAGES) {
      const required = STAGE_HANDLER_REQUIREMENTS[stage];
      if (required.length === 0) continue;
      const missingToken = required[0] as symbol;
      const getDep = <T>(token: symbol): T =>
        (token === missingToken ? undefined : c.get<T>(token)) as T;
      const router = new WorkflowRouter(
        rejectingLoader,
        getDep(DI_TYPES.SyncKanbanHandler),
        getDep(DI_TYPES.ResolveCacheHandler),
        getDep(DI_TYPES.DecomposeProjectHandler),
        getDep(DI_TYPES.WriteSpecHandler),
        getDep(DI_TYPES.ImplementHandler),
        getDep(DI_TYPES.EvaluateGateHandler),
        getDep(DI_TYPES.RevisePrHandler),
        getDep(DI_TYPES.PromoteReleaseHandler),
        getDep(DI_TYPES.AutoMergeGate3Handler),
        getDep(DI_TYPES.DeployAndDiscoverHandler),
        c.get(DI_TYPES.ActionOutputPresenter),
        c.get(DI_TYPES.GitWorkspace),
        getDep(DI_TYPES.AdvanceParentProjectHandler),
        c.get(DI_TYPES.ProcessEnv),
        getDep(DI_TYPES.ImplementDecideHandler),
        getDep(DI_TYPES.ReviseDecideHandler),
        getDep(DI_TYPES.TokenScopeHandler),
        ["resolve-lock"],
      );
      const res = await router.run(stage);
      assert.equal(res.success, false, stage);
      assert.equal(res.code, ErrorCode.InternalError, stage);
      assert.equal(loaderInvoked, false, stage);
    }
  });

  it("リポジトリ全体の @optional() が 28 か所以下である", () => {
    const files = [
      ...collectTsFiles(join(repoRoot, "core")),
      ...collectTsFiles(join(repoRoot, "src")),
    ];
    let totalOptionalCount = 0;
    for (const file of files) {
      const matches = readFileSync(file, "utf8").match(/@optional\s*\(/g);
      totalOptionalCount += matches?.length ?? 0;
    }
    assert.ok(
      totalOptionalCount <= 28,
      `@optional() の総数が上限 28 を超過しています: ${totalOptionalCount}`,
    );
  });
});
