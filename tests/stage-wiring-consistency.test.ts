import "reflect-metadata";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, it } from "node:test";
import { ErrorCode } from "../core/entities/errors/index.ts";
import { DI_TYPES } from "../src/DITypes.ts";
import {
  buildApplyContainer,
  buildDecideContainer,
  buildThinkContainer,
  createContainer,
  DECIDE_STAGES,
  TRANSLATE_README_STAGE,
} from "../src/di.config.ts";
import {
  type IWorkflowRouter,
  WORKFLOW_STAGES,
} from "../src/router/interfaces/IWorkflowRouter.ts";

const repoRoot = resolve(import.meta.dirname, "..");
const stagesDir = join(repoRoot, "src", "stages");
const workflowsDir = join(repoRoot, ".github", "workflows");
const routerPath = "src/router/implement/WorkflowRouter.ts";

/** reusable-*.yml から直接参照されない WORKFLOW_STAGES の許可リスト（根拠付き）。 */
const UNREFERENCED_IN_WORKFLOWS_ALLOWLIST: Readonly<Record<string, string>> = {
  "resolve-cache":
    "キャッシュ解決は composite action / 内部処理から利用され、reusable の run-stage には現れない",
  "resolve-token-scope":
    "GitHub App トークンのアクセス先解決は prepare-trusted-stage composite action から直接起動され、reusable の run-stage には現れない",
  "verify-app-repos":
    "App インストール先の事前検査は prepare-trusted-stage composite action から直接起動され、reusable の run-stage には現れない",
  "resolve-dispatch-scope":
    "Cross-Repo 親 dispatch トークンの owner スコープ解決は run-stage composite action 内部から直接起動され、reusable の stage 入力には現れない",
  "dispatch-cross-parent":
    "Cross-Repo 親 advance-parent の workflow_dispatch 送信は run-stage composite action 内部から直接起動され、reusable の stage 入力には現れない",
};

const sorted = (xs: Iterable<string>): string[] => [...new Set(xs)].sort();
const diff = (a: string[], b: string[]): string[] =>
  a.filter((x) => !b.includes(x));

const routable = sorted(WORKFLOW_STAGES);
const expectedStages = sorted([
  ...WORKFLOW_STAGES,
  ...DECIDE_STAGES,
  TRANSLATE_README_STAGE,
]);

const stageFiles = readdirSync(stagesDir)
  .filter((f) => f.endsWith(".ts"))
  .map((f) => f.replace(/\.ts$/, ""));

const workflowStages = (): Map<string, string[]> => {
  const out = new Map<string, string[]>();
  for (const f of readdirSync(workflowsDir)) {
    if (!/^reusable-.*\.yml$/.test(f)) continue;
    const text = readFileSync(join(workflowsDir, f), "utf8");
    for (const m of text.matchAll(/^\s+stage:\s+(\S+)/gm)) {
      const name = m[1] as string;
      out.set(name, [...(out.get(name) ?? []), f]);
    }
  }
  return out;
};

describe("stage 配線整合性", () => {
  it("src/stages/*.ts の集合が WORKFLOW_STAGES ∪ DECIDE_STAGES ∪ translate-readme と一致する", () => {
    const actual = sorted(stageFiles);
    assert.deepEqual(
      actual,
      expectedStages,
      `src/stages の不一致: 不足=${JSON.stringify(diff(expectedStages, actual))} 余剰=${JSON.stringify(diff(actual, expectedStages))}`,
    );
  });

  it("各 stages ファイルがファイル名と同じ引数で runWorkflowStage を呼ぶ", () => {
    for (const name of stageFiles) {
      const src = readFileSync(join(stagesDir, `${name}.ts`), "utf8");
      const called = [...src.matchAll(/runWorkflowStage\(\s*"([^"]+)"/g)].map(
        (m) => m[1],
      );
      assert.deepEqual(
        called,
        [name],
        `src/stages/${name}.ts の runWorkflowStage 引数が不一致: ${JSON.stringify(called)}`,
      );
    }
  });

  it("WorkflowRouter の case 集合が WORKFLOW_STAGES と一致し DECIDE_STAGES を含む", () => {
    const src = readFileSync(join(repoRoot, routerPath), "utf8");
    const cases = sorted(
      [...src.matchAll(/case\s+"([^"]+)"\s*:/g)].map((m) => m[1] as string),
    );
    assert.deepEqual(
      cases,
      routable,
      `${routerPath} の case 不一致: 不足=${JSON.stringify(diff(routable, cases))} 余剰=${JSON.stringify(diff(cases, routable))}`,
    );
    for (const d of DECIDE_STAGES)
      assert.equal(
        cases.includes(d),
        true,
        `${routerPath} に ${d} の case がない`,
      );
  });

  it("reusable-*.yml の stage: がすべて既知ステージで src/stages に実在する", () => {
    const known = sorted([...WORKFLOW_STAGES, ...DECIDE_STAGES]);
    for (const [stage, files] of workflowStages()) {
      assert.equal(
        known.includes(stage),
        true,
        `未知の stage "${stage}" (${files.join(", ")})`,
      );
      assert.equal(
        stageFiles.includes(stage),
        true,
        `src/stages/${stage}.ts が存在しない (${files.join(", ")})`,
      );
    }
  });

  it("reusable-*.yml から未参照の WORKFLOW_STAGES は許可リストと一致する", () => {
    const referenced = new Set(workflowStages().keys());
    const unreferenced = sorted(
      WORKFLOW_STAGES.filter((s) => !referenced.has(s)),
    );
    const allowed = sorted(Object.keys(UNREFERENCED_IN_WORKFLOWS_ALLOWLIST));
    assert.deepEqual(
      unreferenced,
      allowed,
      `許可リスト外の未参照=${JSON.stringify(diff(unreferenced, allowed))} 参照済みなのに許可リストにある=${JSON.stringify(diff(allowed, unreferenced))} (.github/workflows/reusable-*.yml)`,
    );
  });

  it("統合コンテナから WorkflowRouter が解決でき、段階別コンテナが必要な束縛を持つ", () => {
    const env = {} as NodeJS.ProcessEnv;
    const router = createContainer(env).get<IWorkflowRouter>(
      DI_TYPES.WorkflowRouter,
    );
    assert.equal(typeof router.run, "function");
    const decide = buildDecideContainer(env);
    assert.equal(decide.isBound(DI_TYPES.ImplementDecideHandler), true);
    assert.equal(decide.isBound(DI_TYPES.ReviseDecideHandler), true);
    assert.equal(decide.isBound(DI_TYPES.GitPublisher), false);
    const think = buildThinkContainer(env);
    assert.equal(think.isBound(DI_TYPES.ImplementThinkHandler), true);
    assert.equal(think.isBound(DI_TYPES.GitPublisher), false);
    const apply = buildApplyContainer(env);
    assert.equal(apply.isBound(DI_TYPES.ImplementApplyHandler), true);
    assert.equal(apply.isBound(DI_TYPES.GitPublisher), true);
  });

  it("未知のステージ名は ValidationError になる", async () => {
    const router = createContainer(
      {} as NodeJS.ProcessEnv,
    ).get<IWorkflowRouter>(DI_TYPES.WorkflowRouter);
    for (const stage of [
      "non-existent-stage",
      TRANSLATE_README_STAGE,
      "evaluate-gate",
    ]) {
      const res = await router.run(stage);
      assert.equal(
        !res.success && res.code === ErrorCode.ValidationError,
        true,
        `${stage} が ValidationError にならない`,
      );
    }
  });

  it("UNREFERENCED_IN_WORKFLOWS_ALLOWLIST は resolve-cache のみである", () => {
    assert.deepEqual(
      sorted(Object.keys(UNREFERENCED_IN_WORKFLOWS_ALLOWLIST)),
      sorted([
        "dispatch-cross-parent",
        "resolve-cache",
        "resolve-dispatch-scope",
        "resolve-token-scope",
        "verify-app-repos",
      ]),
    );
  });
});
