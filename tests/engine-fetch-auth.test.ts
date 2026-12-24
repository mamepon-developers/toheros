import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import {
  expandLocalCompositeSteps,
  parseWorkflowYaml,
} from "./helpers/workflow-yaml-parser.ts";

const REPO_ROOT = join(import.meta.dirname, "..");
const WORKFLOWS_DIR = join(REPO_ROOT, ".github", "workflows");
const ACTIONS_DIR = join(REPO_ROOT, ".github", "actions");

const workflowFiles = readdirSync(WORKFLOWS_DIR)
  .filter((name) => /^reusable-.*\.yml$/.test(name))
  .sort();

/** YAML パーサー依存を追加しないため、`- name:` 単位でステップ本文を分割する。 */
function splitSteps(source: string): string[] {
  return source
    .split(/^(?=\s*- name: )/m)
    .filter((chunk) => /^\s*- name: /.test(chunk));
}

function stepsByName(source: string, name: string): string[] {
  return splitSteps(source).filter((step) =>
    new RegExp(`^\\s*- name: ${name}\\b`).test(step),
  );
}

describe("reusable workflow のエンジン取得認証", () => {
  it("reusable-*.yml が 10 本存在する", () => {
    assert.equal(workflowFiles.length, 10, workflowFiles.join(", "));
  });

  for (const file of workflowFiles) {
    describe(file, () => {
      const source = readFileSync(join(WORKFLOWS_DIR, file), "utf8");
      const tokenSteps = stepsByName(
        source,
        "Generate Engine GitHub App Installation Token",
      );
      const checkoutSteps = stepsByName(
        source,
        "Checkout AI Loop Engine Modules",
      );

      it("エンジン用トークン発行ステップが存在する", () => {
        assert.ok(tokenSteps.length >= 1);
        for (const step of tokenSteps) {
          assert.match(step, /id: engine-app-token/);
          assert.match(step, /uses: actions\/create-github-app-token@/);
        }
      });

      it("permission-contents: read のみを要求する", () => {
        for (const step of tokenSteps) {
          const perms = step.match(/^\s*permission-[\w-]+:.*$/gm) ?? [];
          assert.deepEqual(
            perms.map((p) => p.trim()),
            ["permission-contents: read"],
          );
        }
      });

      it("repositories が OIDC engine-repo 由来である", () => {
        for (const step of tokenSteps) {
          assert.match(
            step,
            /repositories: \$\{\{ steps\.engine-repo\.outputs\.repo \}\}/,
          );
        }
        assert.match(source, /id: engine-repo/);
        assert.match(source, /audience=toheros-engine-ref/);
        assert.match(source, /ACTIONS_ID_TOKEN_REQUEST_URL/);
        assert.match(source, /job_workflow_ref/);
        assert.match(source, /job_workflow_sha/);
      });

      it("owner 一致時のみ発行する条件が付いている", () => {
        for (const step of tokenSteps) {
          const cond = step.match(/^\s*if: (.*)$/m)?.[1] ?? "";
          assert.match(
            source,
            /CALLER_OWNER: \$\{\{ github\.repository_owner \}\}/,
          );
          assert.match(cond, /steps\.engine-repo\.outputs\.repo != ''/);
          assert.match(step, /owner: \$\{\{ github\.repository_owner \}\}/);
        }
      });

      it("取得順が App → 匿名 → PROJECT_PAT である", () => {
        assert.equal(checkoutSteps.length, tokenSteps.length);
        for (const step of checkoutSteps) {
          const app = step.indexOf('fetch_engine "$(helper ENGINE_APP_TOKEN)"');
          const anon = step.indexOf('fetch_engine ""');
          const pat = step.indexOf('fetch_engine "$(helper FALLBACK_PAT)"');
          assert.ok(app >= 0 && anon > app && pat > anon);
          assert.match(step, /FALLBACK_PAT: \$\{\{ secrets\.PROJECT_PAT \}\}/);
          assert.match(
            step,
            /ENGINE_APP_TOKEN: \$\{\{ steps\.engine-app-token\.outputs\.token \}\}/,
          );
        }
      });

      it(".git/config にトークンを残さず credential helper を fetch 限りで使う", () => {
        for (const step of checkoutSteps) {
          assert.match(step, /git -C "\$\{DEST\}" -c credential\.helper= /);
          assert.match(step, /-c "credential\.helper=\$1"/);
          assert.doesNotMatch(step, /git (-C \S+ )?config /);
          assert.doesNotMatch(step, /x-access-token:\$\{?[A-Z_]*TOKEN/);
        }
      });

      it("ブートストラップを行う全ジョブに id-token: write を明示し、./.toheros 読み取り専用化と ./caller 分離を行う (#694)", () => {
        const doc = parseWorkflowYaml(source);
        const wfInputs = (
          doc.on?.workflow_call as
            | { inputs?: Record<string, unknown> }
            | undefined
        )?.inputs;
        assert.ok(wfInputs);
        assert.equal("orchestrator-repo" in wfInputs, false);
        assert.equal("orchestrator-ref" in wfInputs, false);

        for (const [jobId, job] of Object.entries(doc.jobs ?? {})) {
          const hasOidcBootstrap = (job.steps ?? []).some(
            (s) => s.id === "engine-repo",
          );
          if (hasOidcBootstrap) {
            assert.equal(
              typeof job.permissions === "object" &&
                job.permissions["id-token"] === "write",
              true,
              `${file} job "${jobId}" must declare permissions.id-token: write`,
            );
          }
          assert.match(
            JSON.stringify(job),
            /chmod -R a-w.*\$\{GITHUB_WORKSPACE\}\/\.toheros/,
            `${file} job "${jobId}" must make ./.toheros read-only`,
          );
          const expanded = expandLocalCompositeSteps(job, REPO_ROOT);
          const coSteps = (expanded.steps ?? []).filter((s) =>
            (s.uses ?? "").startsWith("actions/checkout@"),
          );
          if (jobId === "decide") {
            assert.equal(
              coSteps.length,
              0,
              `${file} job "decide" must not checkout caller repository`,
            );
            assert.match(
              JSON.stringify(expanded),
              /\$\{GITHUB_WORKSPACE\}\/caller/,
              `${file} job "decide" must prepare empty ./caller directory`,
            );
          } else {
            assert.ok(
              coSteps.some((cs) => cs.with?.path === "caller"),
              `${file} job "${jobId}" must checkout caller repository`,
            );
            for (const cs of coSteps) {
              assert.ok(
                cs.with?.path === "caller" ||
                  (cs.with?.path === ".toheros-default-config" &&
                    cs.with?.ref ===
                      `${"$"}{{ github.event.repository.default_branch }}`),
                `${file} job "${jobId}" unexpected checkout path: ${String(cs.with?.path)}`,
              );
              assert.equal(cs.with?.["persist-credentials"], false);
            }
          }
        }
      });
    });
  }

  it("reusable-board-sync.yml に permissions: { contents: read, id-token: write } を明記し、spec-writer / kanban-sync の App トークンを contents: read に限定する (#694)", () => {
    const kanbanDoc = parseWorkflowYaml(
      readFileSync(join(WORKFLOWS_DIR, "reusable-board-sync.yml"), "utf8"),
    );
    assert.deepEqual(kanbanDoc.jobs?.["sync-kanban"]?.permissions, {
      contents: "read",
      "id-token": "write",
    });

    for (const [file, jobId, expectedContents] of [
      ["reusable-issue-write-spec.yml", "write-spec", "read"],
      ["reusable-board-sync.yml", "sync-kanban", "write"],
    ] as const) {
      const doc = parseWorkflowYaml(
        readFileSync(join(WORKFLOWS_DIR, file), "utf8"),
      );
      const expanded = expandLocalCompositeSteps(
        doc.jobs?.[jobId] ?? {},
        REPO_ROOT,
      );
      const appTokenStep = (expanded.steps ?? []).find(
        (s) =>
          s.id === "app-token" &&
          (s.uses ?? "").startsWith("actions/create-github-app-token@"),
      );
      assert.ok(appTokenStep, `${file} must mint scoped caller app token`);
      assert.equal(
        appTokenStep.with?.["permission-contents"],
        expectedContents,
      );
    }
  });

  it("ANTHROPIC_API_KEY と DEPLOY_SSH_* を composite action の既定値に含めず、該当ステップの env: からのみ渡す (#694)", () => {
    const actionNames = readdirSync(ACTIONS_DIR).sort();
    for (const req of "archive-engine prepare-isolated-stage prepare-trusted-stage run-stage".split(
      " ",
    )) {
      assert.ok(actionNames.includes(req), `missing action ${req}`);
    }
    for (const actionName of actionNames) {
      const actionDoc = parseWorkflowYaml(
        readFileSync(join(ACTIONS_DIR, actionName, "action.yml"), "utf8"),
      );
      const serialized = JSON.stringify({
        inputs: (actionDoc as Record<string, unknown>).inputs,
        outputs: (actionDoc as Record<string, unknown>).outputs,
        runs: (actionDoc as Record<string, unknown>).runs,
      });
      assert.doesNotMatch(serialized, /\bANTHROPIC_API_KEY\b/, actionName);
      assert.doesNotMatch(serialized, /\bDEPLOY_SSH_/, actionName);
    }

    for (const [file, jobId] of [
      ["reusable-issue-write-spec.yml", "write-spec"],
      ["reusable-issue-decompose-project.yml", "decompose-project"],
      ["reusable-release-deploy.yml", "deploy-verify-and-loop"],
    ] as const) {
      const doc = parseWorkflowYaml(
        readFileSync(join(WORKFLOWS_DIR, file), "utf8"),
      );
      const job = doc.jobs?.[jobId];
      assert.ok(job);
      const runStageStep = (job.steps ?? []).find(
        (s) => s.uses === "./.toheros/.github/actions/run-stage",
      );
      assert.ok(runStageStep);
      assert.ok("ANTHROPIC_API_KEY" in (runStageStep.env ?? {}));
      const expanded = expandLocalCompositeSteps(job, REPO_ROOT);
      assert.ok(JSON.stringify(expanded).includes("ANTHROPIC_API_KEY"));
    }

    const gate3Doc = parseWorkflowYaml(
      readFileSync(join(WORKFLOWS_DIR, "reusable-pr-auto-merge.yml"), "utf8"),
    );
    const gate3Job = gate3Doc.jobs?.["auto-merge-gate3"];
    assert.ok(gate3Job);
    assert.equal(
      JSON.stringify(expandLocalCompositeSteps(gate3Job, REPO_ROOT)).includes(
        "ANTHROPIC_API_KEY",
      ),
      false,
    );

    const deployDoc = parseWorkflowYaml(
      readFileSync(join(WORKFLOWS_DIR, "reusable-release-deploy.yml"), "utf8"),
    );
    for (const jobId of [
      "deploy-verify-and-loop",
      "deploy-verify-and-loop-protected",
    ] as const) {
      const runStageStep = (deployDoc.jobs?.[jobId]?.steps ?? []).find(
        (s) => s.uses === "./.toheros/.github/actions/run-stage",
      );
      assert.ok(runStageStep);
      for (const sshVar of [
        "DEPLOY_SSH_HOST",
        "DEPLOY_SSH_USER",
        "DEPLOY_SSH_KEY",
        "DEPLOY_SSH_COMMAND",
        "DEPLOY_SSH_KNOWN_HOSTS",
      ]) {
        assert.ok(
          sshVar in (runStageStep.env ?? {}),
          `${jobId} run-stage step env must pass ${sshVar}`,
        );
      }
    }
  });

  it("4 つの複数ジョブ reusable がバンドル生成前の ENGINE_SHA 再検証と後続ジョブでの ENGINE_SHA 一致検証を維持する (#1006)", () => {
    for (const [file, initJobId] of [
      ["reusable-pr-review.yml", "resolve-lock"],
      ["reusable-issue-implement.yml", "prepare"],
      ["reusable-pr-revise.yml", "prepare"],
      ["reusable-release-promote.yml", "prepare"],
    ] as const) {
      const doc = parseWorkflowYaml(
        readFileSync(join(WORKFLOWS_DIR, file), "utf8"),
      );
      const jobs = doc.jobs ?? {};
      const initJob = jobs[initJobId];
      assert.ok(initJob, `${file} ${initJobId}`);
      const expandedInit = expandLocalCompositeSteps(initJob, REPO_ROOT);
      const archiveStep = (expandedInit.steps ?? []).find(
        (s) => s.name === "Archive Prepared Engine Modules",
      );
      assert.ok(archiveStep?.run, `${file} archive step`);
      assert.equal(
        archiveStep.env?.ENGINE_SHA,
        `${"$"}{{ steps.engine-repo.outputs.engine_sha }}`,
        file,
      );
      assert.match(archiveStep.run, /git -C "\$\{DEST\}" rev-parse HEAD/, file);
      assert.match(
        archiveStep.run,
        /git -C "\$\{DEST\}" status --porcelain --untracked-files=no/,
        file,
      );

      for (const [jobId, job] of Object.entries(jobs)) {
        if (jobId === initJobId) continue;
        const extractStep = (job.steps ?? []).find(
          (s) => s.name === "Extract Prepared AI Loop Engine Modules",
        );
        assert.ok(extractStep?.run, `${file} ${jobId} extract step`);
        assert.match(
          extractStep.run,
          /BUNDLED_SHA="\$\(tr -d '\\r\\n' < "\$\{DEST\}\/dist\/bundled\/ENGINE_SHA"/,
          `${file} ${jobId}`,
        );
        assert.match(
          extractStep.run,
          /\$\{ENGINE_REV\}" != \*"\(\$\{BUNDLED_SHA\}\)"/,
          `${file} ${jobId}`,
        );
      }
    }
  });

  it("reusable-issue-write-spec.yml / reusable-issue-decompose-project.yml が旧 3 action を直接呼ばず prepare-trusted-stage を使用し合計行数が削減されている (#991)", () => {
    let totalLines = 0;
    for (const [file, jobId, expectedContentsPerm] of [
      ["reusable-issue-write-spec.yml", "write-spec", "read"],
      ["reusable-issue-decompose-project.yml", "decompose-project", "write"],
    ] as const) {
      const src = readFileSync(join(WORKFLOWS_DIR, file), "utf8");
      totalLines += src.trimEnd().split("\n").length;
      assert.doesNotMatch(
        src,
        /\.\/\.toheros\/\.github\/actions\/(?:app-token|checkout-target|setup-engine)\b/,
        file,
      );
      const doc = parseWorkflowYaml(src);
      const job = doc.jobs?.[jobId];
      assert.ok(job, `${file} ${jobId}`);
      assert.equal(
        (job.steps ?? []).filter((s) => s.id === "engine-repo").length,
        1,
        `${file} must resolve OIDC once`,
      );
      const prepStep = (job.steps ?? []).find(
        (s) => s.uses === "./.toheros/.github/actions/prepare-trusted-stage",
      );
      assert.ok(prepStep, `${file} must use prepare-trusted-stage`);
      assert.equal(prepStep.with?.["cache-mode"], "read-write", file);
      assert.equal(prepStep.with?.["cache-pm"], "false", file);
      const expanded = expandLocalCompositeSteps(job, REPO_ROOT);
      const minted = (expanded.steps ?? []).find((s) => s.id === "app-token");
      assert.equal(
        minted?.with?.["permission-contents"],
        expectedContentsPerm,
        file,
      );
    }
    assert.ok(
      totalLines < 457,
      `combined line count (${totalLines}) must be reduced from 457`,
    );
  });
});
