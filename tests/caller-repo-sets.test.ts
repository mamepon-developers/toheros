import "reflect-metadata";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import {
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, it } from "node:test";
import { DEFAULT_PARENT_PROJECT_INTEGRATION_PR_TITLE_TEMPLATE } from "../core/entities/constants/index.ts";
import type { IGitHubHttpClient } from "../core/entities/utility/index.ts";
import { IssueNumber, RepositorySlug } from "../core/entities/vo/index.ts";
import { getExpectedStarterFileTextAsync } from "../scripts/build-caller-templates.mjs";
import { GitHubWorkflowDispatchApi } from "../src/client/implement/GitHubWorkflowDispatchApi.ts";
import { DI_TYPES } from "../src/DITypes.ts";
import { createContainer } from "../src/di.config.ts";
import { WorkflowPinLogic } from "../src/logic/implement/WorkflowPinLogic.ts";
import type { IConfigLogic } from "../src/logic/interfaces/IConfigLogic.ts";
import { ensureGeneratedStarters } from "./helpers/generated-starters.ts";

const REPO_ROOT = resolve(import.meta.dirname, "..");
const { parentDir: GENERATED_PARENT_DIR, childDir: GENERATED_CHILD_DIR } =
  await ensureGeneratedStarters();
const PARENT_GITHUB_DIR = join(GENERATED_PARENT_DIR, ".github");
const CHILD_GITHUB_DIR = join(GENERATED_CHILD_DIR, ".github");

const EXPECTED_CHILD_WORKFLOWS = [
  "board-sync.yml",
  "issue-decompose-project.yml",
  "issue-implement.yml",
  "issue-write-spec.yml",
  "pr-auto-merge.yml",
  "pr-review.yml",
  "pr-revise.yml",
  "release-deploy.yml",
  "release-promote.yml",
] as const;

const EXPECTED_PARENT_WORKFLOWS = [
  "board-sync.yml",
  "issue-decompose-group.yml",
  "issue-decompose-project.yml",
  "issue-write-spec.yml",
] as const;

const EXPECTED_SCRIPTS = [
  "cost-dashboard.sh",
  "setup-board.sh",
  "setup-labels.sh",
  "smoke-test.sh",
] as const;

function loadGitTagCommitMap(): Map<string, string> {
  const tagsRaw = execFileSync("git", ["tag", "-l"], {
    cwd: REPO_ROOT,
    encoding: "utf8",
  });
  const map = new Map<string, string>();
  for (const line of tagsRaw.split(/\r?\n/)) {
    const tag = line.trim();
    if (!tag) continue;
    const sha = execFileSync(
      "git",
      ["rev-parse", "--verify", `${tag}^{commit}`],
      {
        cwd: REPO_ROOT,
        encoding: "utf8",
      },
    )
      .trim()
      .toLowerCase();
    map.set(tag, sha);
  }
  return map;
}

describe("templates/caller-repo/{parent,child} スターターセット整合検査 (#1225)", () => {
  it("親用 toheros.config.json に repositories.role: 'parent' と children の設定例があり、normalizeConfig で正常にパースできる", () => {
    const rawText = readFileSync(
      join(PARENT_GITHUB_DIR, "toheros.config.json"),
      "utf8",
    );
    const configLogic = createContainer({}).get<IConfigLogic>(
      DI_TYPES.ConfigLogic,
    );
    const parsed = configLogic.parseConfigJson(
      rawText,
      "parent starter config",
    );
    const rawRepos = (parsed as { repositories?: Record<string, unknown> })
      .repositories;
    assert.ok(rawRepos, "repositories section should exist in parent starter");
    assert.equal(rawRepos.role, "parent");
    assert.ok(
      Array.isArray(rawRepos.children) && rawRepos.children.length > 0,
      "repositories.children example should be non-empty",
    );
    assert.deepEqual(configLogic.collectRiskFloorWarnings(parsed), []);

    const normalized = configLogic.normalizeConfig(parsed);
    assert.equal(normalized.repositories?.role?.getValue(), "parent");
    assert.ok((normalized.repositories?.children.length ?? 0) > 0);
    assert.ok(
      normalized.repositories?.children.every((c) => c.slug.isValid()),
      "all example child repository slugs must be valid RepositorySlug",
    );
    assert.equal(
      configLogic.resolveRepositoryRole(normalized.repositories).getValue(),
      "parent",
    );
    assert.equal(
      normalized.pullRequest.projectIntegration.titleTemplate.getValue(),
      DEFAULT_PARENT_PROJECT_INTEGRATION_PR_TITLE_TEMPLATE,
    );
    assert.equal(
      normalized.commands.smokeTest.getValue(),
      "bash .github/scripts/smoke-test.sh --role parent",
    );
  });

  it("親用セットのワークフロー集合がちょうど board-sync.yml / issue-decompose-group.yml / issue-decompose-project.yml / issue-write-spec.yml である", () => {
    const parentWorkflows = readdirSync(join(PARENT_GITHUB_DIR, "workflows"))
      .filter((f) => f.endsWith(".yml"))
      .sort();
    assert.deepEqual(parentWorkflows, [...EXPECTED_PARENT_WORKFLOWS]);
  });

  it("GitHubWorkflowDispatchApi が dispatch するワークフローファイル名が親用スターターに存在する (#1256)", async () => {
    const paths: string[] = [];
    const http: IGitHubHttpClient = {
      rest: async <T>(p: string) =>
        (paths.push(p) ? { default_branch: "main" } : {}) as T,
      restText: async () => "",
      graphql: async <T>() => ({}) as T,
    };
    const target = {
      repository: new RepositorySlug("my-org/parent-repo"),
      parentIssueNumber: new IssueNumber(100),
    };
    await new GitHubWorkflowDispatchApi(http).dispatchParentAdvance(target);
    const wf = paths[1]?.split("/workflows/")[1]?.split("/")[0] ?? "";
    assert.equal(wf, "board-sync.yml");
    assert.equal(existsSync(join(PARENT_GITHUB_DIR, "workflows", wf)), true);
  });

  it("子用セットに issue-decompose-project.yml を含む全 9 ワークフローが含まれる", () => {
    const childWorkflows = readdirSync(join(CHILD_GITHUB_DIR, "workflows"))
      .filter((f) => f.endsWith(".yml"))
      .sort();
    assert.ok(childWorkflows.includes("issue-decompose-project.yml"));
    assert.deepEqual(childWorkflows, [...EXPECTED_CHILD_WORKFLOWS]);
  });

  it("両セットの全ワークフローの uses: が 40 桁 SHA 固定 + # vX.Y.Z コメント付きで WorkflowPinLogic の検査を通る", () => {
    const pinLogic = new WorkflowPinLogic();
    const engineRepoSlug = "mamepon-developers/toheros";
    const tagToCommitSha = loadGitTagCommitMap();

    for (const [setName, githubDir] of [
      ["parent", PARENT_GITHUB_DIR],
      ["child", CHILD_GITHUB_DIR],
    ] as const) {
      const wfDir = join(githubDir, "workflows");
      const files = readdirSync(wfDir)
        .filter((f) => f.endsWith(".yml"))
        .sort();
      assert.ok(files.length > 0, `${setName} should contain workflows`);
      for (const file of files) {
        const yaml = readFileSync(join(wfDir, file), "utf8");
        const res = pinLogic.verifyPins(yaml, engineRepoSlug, tagToCommitSha);
        assert.equal(
          res.success,
          true,
          `${setName}/${file}: ${res.success ? "" : res.message}`,
        );
        if (!res.success) continue;
        assert.equal(res.data?.length, 1);
      }
    }
  });

  it("両セットの全 .sh が同一内容で実行権限を持ち、--role 省略時および不正値で非 0 終了し、smoke-test.sh は --role parent|child で正常動作する", async () => {
    const parentScripts = readdirSync(join(PARENT_GITHUB_DIR, "scripts"))
      .filter((f) => f.endsWith(".sh"))
      .sort();
    const childScripts = readdirSync(join(CHILD_GITHUB_DIR, "scripts"))
      .filter((f) => f.endsWith(".sh"))
      .sort();
    assert.deepEqual(parentScripts, [...EXPECTED_SCRIPTS]);
    assert.deepEqual(childScripts, [...EXPECTED_SCRIPTS]);

    const isolatedDir = mkdtempSync(join(tmpdir(), "caller-repo-sets-sh-"));
    try {
      const cleanEnv: NodeJS.ProcessEnv = { ...process.env };
      delete cleanEnv.REPO_ROLE;
      delete cleanEnv.ROLE;
      delete cleanEnv.OPT_ROLE;

      for (const scriptName of EXPECTED_SCRIPTS) {
        const parentPath = join(PARENT_GITHUB_DIR, "scripts", scriptName);
        const childPath = join(CHILD_GITHUB_DIR, "scripts", scriptName);

        assert.notEqual(
          statSync(parentPath).mode & 0o111,
          0,
          `parent ${scriptName} must be executable`,
        );
        assert.notEqual(
          statSync(childPath).mode & 0o111,
          0,
          `child ${scriptName} must be executable`,
        );
        assert.equal(
          readFileSync(parentPath, "utf8"),
          await getExpectedStarterFileTextAsync(
            "parent",
            `.github/scripts/${scriptName}`,
          ),
          `parent ${scriptName} must match generated caller template output`,
        );
        assert.equal(
          readFileSync(childPath, "utf8"),
          await getExpectedStarterFileTextAsync(
            "child",
            `.github/scripts/${scriptName}`,
          ),
          `child ${scriptName} must match generated caller template output`,
        );

        for (const [setName, scriptPath] of [
          ["parent", parentPath],
          ["child", childPath],
        ] as const) {
          execFileSync("bash", ["-n", scriptPath]);

          const omitRes = spawnSync("bash", [scriptPath], {
            cwd: isolatedDir,
            env: { ...cleanEnv, REPO_ROLE: "parent" },
            encoding: "utf8",
          });
          assert.notEqual(
            omitRes.status,
            0,
            `${setName}/${scriptName} must exit non-zero when --role is omitted`,
          );
          assert.match(
            omitRes.stderr,
            /--role/,
            `${setName}/${scriptName} stderr should mention --role (got: ${omitRes.stderr})`,
          );

          const invalidRes = spawnSync(
            "bash",
            [scriptPath, "--role", "invalid"],
            {
              cwd: isolatedDir,
              env: cleanEnv,
              encoding: "utf8",
            },
          );
          assert.notEqual(
            invalidRes.status,
            0,
            `${setName}/${scriptName} must exit non-zero for invalid --role`,
          );
          assert.match(invalidRes.stderr, /--role/);
        }
      }

      for (const [role, githubDir] of [
        ["parent", PARENT_GITHUB_DIR],
        ["child", CHILD_GITHUB_DIR],
      ] as const) {
        const smokePath = join(githubDir, "scripts", "smoke-test.sh");
        const okRes = spawnSync("bash", [smokePath, "--role", role], {
          cwd: isolatedDir,
          env: cleanEnv,
          encoding: "utf8",
        });
        assert.equal(okRes.status, 0, okRes.stderr);
        assert.match(okRes.stdout, /SUCCESS: Smoke verification passed!/);
      }
    } finally {
      rmSync(isolatedDir, { recursive: true, force: true });
    }
  });
});
