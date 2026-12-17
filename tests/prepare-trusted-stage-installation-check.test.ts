import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import {
  parseWorkflowYaml,
  type YamlObject,
} from "./helpers/workflow-yaml-parser.ts";

const REPO_ROOT = join(import.meta.dirname, "..");

const linkSourceEngine = (dir: string): void => {
  const engineDir = join(dir, "toheros-engine");
  mkdirSync(engineDir, { recursive: true });
  for (const entry of [
    "node_modules",
    "src",
    "core",
    "prompts",
    "templates",
    "package.json",
    "tsconfig.json",
  ]) {
    symlinkSync(join(REPO_ROOT, entry), join(engineDir, entry));
  }
};

type Step = { id?: string; name?: string; if?: string; run?: string };

const loadSteps = (): Step[] => {
  const raw = readFileSync(
    join(
      REPO_ROOT,
      ".github",
      "actions",
      "prepare-trusted-stage",
      "action.yml",
    ),
    "utf8",
  );
  const parsed = parseWorkflowYaml(raw) as YamlObject;
  return ((parsed.runs as YamlObject)?.steps ?? []) as Step[];
};

const findCheckStep = (): Step => {
  const step = loadSteps().find((s) => s.id === "verify-app-repos");
  assert.ok(step?.run, "verify-app-repos step must exist");
  return step;
};

const runCheck = (
  env: Record<string, string>,
): {
  status: number | null;
  stdout: string;
  stderr: string;
  summary: string;
} => {
  const step = findCheckStep();
  const dir = mkdtempSync(join(tmpdir(), "toheros-install-check-"));
  try {
    linkSourceEngine(dir);
    const summaryPath = join(dir, "summary.md");
    const res = spawnSync("bash", ["-c", step.run as string], {
      cwd: dir,
      encoding: "utf8",
      env: {
        PATH: process.env.PATH ?? "",
        RUNNER_TEMP: dir,
        CALLER_OWNER: "my-org",
        CONFIG_PATH: ".github/toheros.config.json",
        GITHUB_STEP_SUMMARY: summaryPath,
        ...env,
      },
    });
    const summary = existsSync(summaryPath)
      ? readFileSync(summaryPath, "utf8")
      : "";
    return {
      status: res.status,
      stdout: res.stdout,
      stderr: res.stderr,
      summary,
    };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
};

describe("prepare-trusted-stage App インストール先の事前検査 (#1181)", () => {
  it("検査ステップが存在し app-token-self より後ろに位置する", () => {
    const steps = loadSteps();
    const checkIdx = steps.findIndex((s) => s.id === "verify-app-repos");
    const selfIdx = steps.findIndex((s) => s.id === "app-token-self");
    assert.ok(checkIdx >= 0);
    assert.ok(selfIdx >= 0);
    assert.ok(checkIdx > selfIdx);
  });

  it("if が inputs.app-id 非空かつ has-related == 'true' を要求する", () => {
    const cond = String(findCheckStep().if ?? "");
    assert.match(cond, /inputs\.app-id != ''/);
    assert.match(cond, /steps\.token-repos\.outputs\.has-related == 'true'/);
  });

  it("不足 repo がある場合は Summary とエラーに repo 名が含まれ非 0 終了する", () => {
    const res = runCheck({
      REQUESTED_REPOS: "child-a,child-b",
      HAS_RELATED: "true",
      INSTALLED_REPOS: "my-org/child-a",
    });
    assert.notEqual(res.status, 0);
    assert.match(res.stderr, /::error::.*my-org\/child-b/);
    assert.match(res.summary, /my-org\/child-b/);
    assert.doesNotMatch(
      res.summary,
      /Missing Repositories\n\n- `my-org\/child-a`/,
    );
  });

  it("すべて含まれる場合はエラーも Summary もなく 0 終了する", () => {
    const res = runCheck({
      REQUESTED_REPOS: "child-a,CHILD-B",
      HAS_RELATED: "true",
      INSTALLED_REPOS: "my-org/child-a,my-org/child-b",
    });
    assert.equal(res.status, 0);
    assert.equal(res.stderr, "");
    assert.equal(res.summary, "");
  });

  it("repositories 設定なし (has-related=false) では no-op になる", () => {
    const res = runCheck({
      REQUESTED_REPOS: "parent-repo",
      HAS_RELATED: "false",
    });
    assert.equal(res.status, 0);
    assert.equal(res.stderr, "");
    assert.equal(res.summary, "");
  });

  it("別オーナーの slug は検査対象に含まれない", () => {
    const res = runCheck({
      REQUESTED_REPOS: "other-org/external-repo,my-org/child-a,my-org/child-z",
      HAS_RELATED: "true",
      INSTALLED_REPOS: "my-org/child-a",
    });
    assert.notEqual(res.status, 0);
    assert.doesNotMatch(res.stderr, /external-repo/);
    assert.doesNotMatch(res.summary, /external-repo/);
    assert.match(res.summary, /my-org\/child-z/);

    const only = runCheck({
      REQUESTED_REPOS: "other-org/external-repo",
      HAS_RELATED: "true",
      INSTALLED_REPOS: "",
    });
    assert.equal(only.status, 0);
    assert.equal(only.summary, "");
  });

  it("トークン値・private key を echo や Summary に出力しない", () => {
    const step = findCheckStep();
    const run = String(step.run);
    assert.doesNotMatch(run, /echo[^\n]*(TOKEN|PRIVATE|private-key)/i);
    assert.doesNotMatch(run, /private-key|PRIVATE_KEY/);
    assert.doesNotMatch(
      run,
      /console\.(log|error)\([^\n]*process\.env\.INSTALLATION_TOKEN/,
    );

    const secret = "ghs_SECRET_TOKEN_VALUE_1234567890";
    const res = runCheck({
      REQUESTED_REPOS: "child-a",
      HAS_RELATED: "true",
      INSTALLATION_TOKEN: secret,
      GH_API_URL: "http://127.0.0.1:1",
    });
    assert.notEqual(res.status, 0);
    for (const out of [res.stdout, res.stderr, res.summary]) {
      assert.ok(!out.includes(secret));
    }
  });
});
