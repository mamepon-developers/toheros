import assert from "node:assert/strict";
import { type SpawnSyncReturns, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, it } from "node:test";
import {
  parseWorkflowYaml,
  type YamlObject,
} from "./helpers/workflow-yaml-parser.ts";

const REPO_ROOT = resolve(import.meta.dirname, "..");
const WORKFLOW_PATH = join(
  REPO_ROOT,
  ".github",
  "workflows",
  "check-develop-base.yml",
);

describe("check-develop-base.yml (develop 宛て PR の head ブランチ制約 #1195)", () => {
  const rawYaml = readFileSync(WORKFLOW_PATH, "utf8");
  const doc = parseWorkflowYaml(rawYaml);
  const job = doc.jobs?.["check-develop-head-branch"];
  const step = job?.steps?.[0];

  it("トリガーが pull_request の branches: [develop] のみに限定され、push や main 宛て PR に影響しない", () => {
    const onBlock = (doc.on ?? {}) as YamlObject;
    assert.deepEqual(Object.keys(onBlock), ["pull_request"]);
    const prTrigger = (onBlock.pull_request ?? {}) as YamlObject;
    assert.deepEqual(prTrigger.branches, ["develop"]);
    assert.deepEqual(prTrigger.types, [
      "opened",
      "reopened",
      "synchronize",
      "edited",
    ]);
  });

  it("最小権限（contents: read のみ）で、github.head_ref を env 経由で参照し run 内で GitHub Actions 式を直接展開しない", () => {
    assert.deepEqual(doc.permissions, { contents: "read" });
    assert.ok(job, "check-develop-head-branch job must exist");
    assert.equal(job.permissions, undefined);
    assert.ok(step?.run, "verification run step must exist");

    // 外部 action を使う場合は 40 桁コミット SHA で固定されていること
    for (const s of job.steps ?? []) {
      if (s.uses) {
        assert.match(s.uses, /@[0-9a-f]{40}$/);
      }
    }

    assert.equal(step.env?.HEAD_REF, `${"$"}{{ github.head_ref }}`);
    assert.doesNotMatch(
      step.run,
      /\$\{\{/,
      "run script must never interpolate GitHub Actions expressions directly",
    );
  });

  it("feature/tag-x.y.z（v 無し 3 セグメント SemVer）のみ成功する", () => {
    const runScript = step?.run;
    assert.ok(runScript);
    const validBranches = [
      "feature/tag-2.6.2",
      "feature/tag-0.0.1",
      "feature/tag-3.0.1",
      "feature/tag-10.20.30",
    ];

    for (const headRef of validBranches) {
      const res: SpawnSyncReturns<string> = spawnSync(
        "bash",
        ["-c", runScript],
        {
          encoding: "utf8",
          env: {
            ...process.env,
            HEAD_REF: headRef,
            BASE_REF: "develop",
          },
        },
      );
      assert.equal(
        res.status,
        0,
        `expected '${headRef}' to pass (stderr: ${res.stderr})`,
      );
      assert.match(res.stdout, /OK:/);
    }
  });

  it("feature/tag-x.y.z 以外のブランチ（子 Issue・統合・v 付き・例外候補・インジェクション文字列）をすべて拒否し理由を出力する", () => {
    const runScript = step?.run;
    assert.ok(runScript);
    const dir = mkdtempSync(join(tmpdir(), "develop-guard-test-"));
    try {
      const pwnFile = join(dir, "pwned");
      const invalidBranches = [
        "feature/issue-123",
        "feature/base-issue-45",
        "ai/issue-1",
        "ai/project-10",
        "feature/tag-2.6",
        "feature/tag-2.6.2.1",
        "feature/tag-x.y.z",
        "feature/tag-2.6.2-foo",
        "feature/tag-2.6.2-rc.1",
        "feature/tag-v2.6.2",
        "hotfix/urgent",
        "dependabot/github_actions/actions-checkout-7.0.1",
        "chore/bump-engine-v3.0.0",
        "main",
        "",
        " feature/tag-2.6.2",
        "feature/tag-2.6.2 ",
        "feature/tag-2.6.2\nfeature/issue-1",
        `$(touch ${pwnFile})`,
        `feature/tag-2.6.2; touch ${pwnFile}`,
      ];

      for (const headRef of invalidBranches) {
        const res: SpawnSyncReturns<string> = spawnSync(
          "bash",
          ["-c", runScript],
          {
            cwd: dir,
            encoding: "utf8",
            env: {
              ...process.env,
              HEAD_REF: headRef,
              BASE_REF: "develop",
            },
          },
        );
        assert.notEqual(
          res.status,
          0,
          `expected '${JSON.stringify(headRef)}' to be rejected`,
        );
        assert.match(
          res.stderr,
          /feature\/tag-x\.y\.z/,
          `stderr must explain only feature/tag-x.y.z is allowed (got: ${res.stderr})`,
        );
      }
      assert.equal(
        existsSync(pwnFile),
        false,
        "HEAD_REF must never be evaluated as shell command",
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
