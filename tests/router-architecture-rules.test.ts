import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { describe, it } from "node:test";

const ROOT = resolve(import.meta.dirname, "..");
const ROUTER_DIR = join(ROOT, "src/router");
const IMPLEMENT_DIR = join(ROUTER_DIR, "implement");
const MAX_IMPLEMENT_LINES = 200;
const MAX_HANDLER_LINES = 500;

const collectTsFiles = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory()
      ? collectTsFiles(join(dir, e.name))
      : e.name.endsWith(".ts")
        ? [join(dir, e.name)]
        : [],
  );

const rel = (p: string): string => relative(ROOT, p).split("\\").join("/");
const basename = (p: string): string => p.split("/").pop() ?? p;

/** 権限・コメント・レビュー取得 API の呼び出し箇所。 */
const TRUST_API_CALL =
  /\.(getCollaboratorPermission|listComments|listReviews|listReviewComments)\s*\(/g;

/**
 * 信頼判定 API は TrustPolicy 経由のみ。
 * `getCollaboratorPermission` は例外なし、一覧取得 API は既存ステージ Loader の
 * データ取得用途のみ `allowListApis` で許容する。
 */
export const findTrustPolicyViolations = (
  path: string,
  source: string,
  allowListApis: readonly string[] = [],
): string[] => {
  const name = basename(path);
  if (name === "TrustPolicy.ts" || name === "ITrustPolicy.ts") return [];
  const violations: string[] = [];
  for (const m of source.matchAll(TRUST_API_CALL)) {
    const api = m[1];
    if (api !== "getCollaboratorPermission" && allowListApis.includes(name))
      continue;
    violations.push(`${path}: ${api}`);
  }
  return violations;
};

/** 設定探索・設定 JSON 解析は RouterConfigSource のみ。 */
export const findConfigSourceViolations = (
  path: string,
  source: string,
  allowCandidatesIn: readonly string[] = [],
): string[] => {
  if (basename(path) === "RouterConfigSource.ts") return [];
  const violations: string[] = [];
  for (const token of ["parseConfigJson", "CONFIG_PATH_CANDIDATES"]) {
    if (
      token === "CONFIG_PATH_CANDIDATES" &&
      allowCandidatesIn.includes(basename(path))
    )
      continue;
    if (new RegExp(`\\b${token}\\b`).test(source))
      violations.push(`${path}: ${token}`);
  }
  return violations;
};

export const findLineLimitViolations = (
  path: string,
  source: string,
  max: number = MAX_IMPLEMENT_LINES,
): string[] => {
  if (basename(path) === "WorkflowRouter.ts") return [];
  const lines = source.replace(/\n$/, "").split("\n").length;
  return lines > max ? [`${path}: ${lines} 行 (上限 ${max})`] : [];
};

// 既存ステージ Loader が Issue/PR データ取得として使う一覧 API（信頼判定ではない）
const LIST_API_ALLOWLIST = [
  "ImplementContextLoader.ts",
  "RevisePrContextLoader.ts",
  "PromoteReleaseContextLoader.ts",
];

// 設定探索ではなく、設定ファイル自体を保護パスに加える用途のみ許容
const CONFIG_CANDIDATES_ALLOWLIST = ["AutoMergeGate3ContextLoader.ts"];

const routerFiles = collectTsFiles(ROUTER_DIR);
const implementFiles = collectTsFiles(IMPLEMENT_DIR);
const read = (p: string): string => readFileSync(p, "utf8");

describe("router アーキテクチャ規約: 検査ロジックの違反検出", () => {
  it("TrustPolicy 以外の権限 API 呼び出しを検出する", () => {
    const bad = "await api.getCollaboratorPermission(repo, login);";
    assert.equal(findTrustPolicyViolations("a/Foo.ts", bad).length, 1);
    assert.equal(findTrustPolicyViolations("a/TrustPolicy.ts", bad).length, 0);
    assert.equal(
      findTrustPolicyViolations("a/Foo.ts", "api.listReviews(r, n)").length,
      1,
    );
  });

  it("許可リストは一覧 API のみ免除し getCollaboratorPermission は免除しない", () => {
    assert.equal(
      findTrustPolicyViolations("a/Foo.ts", "x.listComments(r, n)", ["Foo.ts"])
        .length,
      0,
    );
    assert.equal(
      findTrustPolicyViolations(
        "a/Foo.ts",
        "x.getCollaboratorPermission(r, l)",
        ["Foo.ts"],
      ).length,
      1,
    );
  });

  it("RouterConfigSource 以外の設定読込を検出する", () => {
    const bad = "configLogic.parseConfigJson(raw, p); CONFIG_PATH_CANDIDATES";
    assert.equal(findConfigSourceViolations("a/Foo.ts", bad).length, 2);
    assert.equal(
      findConfigSourceViolations("a/RouterConfigSource.ts", bad).length,
      0,
    );
  });

  it("行数超過を検出し WorkflowRouter.ts は除外する", () => {
    const long = `${"x\n".repeat(201)}`;
    assert.equal(findLineLimitViolations("a/Foo.ts", long).length, 1);
    assert.equal(
      findLineLimitViolations("a/Foo.ts", "x\n".repeat(200)).length,
      0,
    );
    assert.equal(
      findLineLimitViolations("a/WorkflowRouter.ts", long).length,
      0,
    );
  });
});

describe("router アーキテクチャ規約: 実ソース検査", () => {
  it("信頼判定 API は TrustPolicy 経由のみで呼ばれる", () => {
    const v = routerFiles.flatMap((p) =>
      findTrustPolicyViolations(rel(p), read(p), LIST_API_ALLOWLIST),
    );
    assert.deepEqual(v, []);
  });

  it("設定探索・設定 JSON 解析は RouterConfigSource.ts に集約されている", () => {
    const v = routerFiles.flatMap((p) =>
      findConfigSourceViolations(rel(p), read(p), CONFIG_CANDIDATES_ALLOWLIST),
    );
    assert.deepEqual(v, []);
  });

  it("src/router/implement/**（WorkflowRouter.ts 除く）は 200 行以下", () => {
    const v = implementFiles.flatMap((p) =>
      findLineLimitViolations(rel(p), read(p)),
    );
    assert.deepEqual(v, []);
  });

  it("src/handler/implement/*Handler.ts は 500 行以下", () => {
    const handlerDir = join(ROOT, "src/handler/implement");
    const v = readdirSync(handlerDir)
      .filter((f) => f.endsWith("Handler.ts"))
      .map((f) => {
        const lines = read(join(handlerDir, f)).trimEnd().split("\n").length;
        return { f, lines };
      })
      .filter(({ lines }) => lines > MAX_HANDLER_LINES)
      .map(
        ({ f, lines }) =>
          `src/handler/implement/${f}: ${lines} 行 (上限 ${MAX_HANDLER_LINES} 行)`,
      );
    assert.deepEqual(v, []);
  });
});
