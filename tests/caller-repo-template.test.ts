import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { WorkflowPinLogic } from "../src/logic/implement/WorkflowPinLogic.ts";
import {
  DEFAULT_CONFIG,
  normalizeConfig,
  type PartialAiLoopConfig,
  parseConfigJson,
} from "./helpers/di-policy-adapters.ts";
import { parseWorkflowYaml } from "./helpers/workflow-yaml-parser.ts";

const REPO_ROOT = join(import.meta.dirname, "..");
const CALLER_GITHUB_DIR = join(
  REPO_ROOT,
  "templates",
  "caller-repo",
  ".github",
);

function readRepoFile(...segments: string[]): string {
  return readFileSync(join(...segments), "utf8");
}

describe("templates/caller-repo starter toheros.config.json", () => {
  const raw = readRepoFile(CALLER_GITHUB_DIR, "toheros.config.json");
  it("is valid JSON and contains branches / pullRequest settings", () => {
    const parsed = JSON.parse(raw) as PartialAiLoopConfig;
    assert.ok(parsed.branches, "branches should be present");
    assert.ok(parsed.pullRequest?.issue, "pullRequest.issue should be present");
    assert.ok(
      parsed.pullRequest?.projectIntegration,
      "pullRequest.projectIntegration should be present",
    );
  });

  it("normalizes branches and pullRequest to the built-in defaults", () => {
    const config = normalizeConfig(parseConfigJson(raw, "starter config"));
    assert.deepEqual(config.branches, DEFAULT_CONFIG.branches);
    assert.deepEqual(config.pullRequest, DEFAULT_CONFIG.pullRequest);
  });
});

describe("templates/caller-repo starter review-gate.yml", () => {
  const workflow = readRepoFile(
    CALLER_GITHUB_DIR,
    "workflows",
    "review-gate.yml",
  );

  it("triggers on AI-labeled PRs or default ai/issue-* branches", () => {
    assert.match(workflow, /types:\s*\[opened,\s*synchronize,\s*labeled\]/);
    assert.ok(
      workflow.includes(
        "contains(github.event.pull_request.labels.*.name, 'AI') || startsWith(github.head_ref, 'ai/issue-')",
      ),
    );
    assert.ok(
      workflow.includes(
        "github.event.action == 'labeled' &&\n        github.event.label.name == 'AI' &&\n        !startsWith(github.head_ref, 'ai/issue-')",
      ),
    );
  });
});

describe("templates/caller-repo starter spec-writer.yml", () => {
  const workflow = readRepoFile(
    CALLER_GITHUB_DIR,
    "workflows",
    "spec-writer.yml",
  );
  const selfWorkflow = readRepoFile(
    REPO_ROOT,
    ".github",
    "workflows",
    "spec-writer.yml",
  );

  it("triggers only on labeled events without opened", () => {
    assert.match(workflow, /types:\s*\[labeled\]/);
    assert.doesNotMatch(workflow, /\bopened\b/);
    assert.match(workflow, /github\.event\.action == 'labeled'/);
    assert.match(
      workflow,
      /!contains\(github\.event\.issue\.body \|\| '', '<!-- ai-spec-generated -->'\)/,
    );
    assert.match(workflow, /github\.event\.label\.name == 'AI'/);
  });

  it("self-hosted .github/workflows/spec-writer.yml omits opened and matches starter trigger", () => {
    assert.match(selfWorkflow, /types:\s*\[labeled\]/);
    assert.doesNotMatch(selfWorkflow, /\bopened\b/);
    assert.equal(selfWorkflow, workflow);
  });
});

describe("branch naming / PR template documentation", () => {
  it("README documents branches / pullRequest keys, placeholders and feature/ example", () => {
    const readme = readRepoFile(REPO_ROOT, "README.md");
    for (const expected of [
      "`branches.projectBase`",
      "`branches.issue`",
      "`branches.childIssue`",
      "`pullRequest.issue.titleTemplate`",
      "`pullRequest.projectIntegration.bodyTemplatePath`",
      "{{ISSUE_NUMBER}}",
      "{{ISSUE_TITLE}}",
      "{{HEAD_BRANCH}}",
      "{{BASE_BRANCH}}",
      "{{PROJECT_OVERVIEW}}",
      "{{SUB_ISSUE_LIST}}",
      "{{BASE_BRANCH_NOTE}}",
      "feature/base-issue-{{ISSUE_NUMBER}}",
      "feature/issue-{{ISSUE_NUMBER}}",
      "contains(github.event.pull_request.labels.*.name, 'AI')",
    ]) {
      assert.ok(readme.includes(expected), `README should mention ${expected}`);
    }
  });

  it("README documents Projects v2 built-in workflows to turn ON and OFF", () => {
    const readme = readRepoFile(REPO_ROOT, "README.md");
    for (const expected of [
      "`Auto-add to project`",
      "`Item added to project`（Status: Backlog）",
      "`Item closed`",
      "`Pull request merged`",
      "`Code review approved`",
      "`Code changes requested`",
    ]) {
      assert.ok(readme.includes(expected), `README should mention ${expected}`);
    }
    assert.match(readme, /\| `Item closed` \| \*\*OFF\*\* \|/);
    assert.match(readme, /Projects v2 標準の Workflows[^\n]*\*\*OFF\*\*/);
    assert.match(readme, /`Release`[^\n]*`Wait`[^\n]*上書き/);
  });

  it("README defines the 3-tier workflow responsibility classification", () => {
    const readme = readRepoFile(REPO_ROOT, "README.md");
    for (const heading of [
      "GitHub Projects v2（カンバン）標準 Workflows でやるべき機能",
      "GitHub Actions の決定論的コードでやるべき機能（Claude は使わない）",
      "Claude（LLM）に実現させるべき機能",
    ]) {
      assert.ok(readme.includes(heading), `README should define ${heading}`);
    }
  });

  it("README splits Claude prompts into Haiku and Sonnet tables", () => {
    const readme = readRepoFile(REPO_ROOT, "README.md");
    const haikuAt = readme.indexOf("#### 3-1. Haiku");
    const sonnetAt = readme.indexOf("#### 3-2. Sonnet");
    const endAt = readme.indexOf("## 5. ディレクトリ構成");
    assert.ok(haikuAt >= 0 && sonnetAt > haikuAt && endAt > sonnetAt);
    const haiku = readme.slice(haikuAt, sonnetAt);
    const sonnet = readme.slice(sonnetAt, endAt);
    for (const name of [
      "spec-decider",
      "implement-decider",
      "acceptance-checker",
      "review-judge",
      "revise-decider",
      "revision-summarizer",
      "issue-discoverer",
    ]) {
      assert.ok(haiku.includes(`**\`${name}.md\`**`), `${name} は Haiku 側`);
      assert.ok(!sonnet.includes(`**\`${name}.md\`**`));
    }
    for (const name of [
      "project-decomposer",
      "spec-writer",
      "implementer",
      "pr-reviser",
      "conflict-resolver",
    ]) {
      assert.ok(sonnet.includes(`**\`${name}.md\`**`), `${name} は Sonnet 側`);
      assert.ok(!haiku.includes(`**\`${name}.md\`**`));
    }
  });

  it("README documents scriptable vs non-scriptable Projects v2 settings and API limits", () => {
    const readme = readRepoFile(REPO_ROOT, "README.md");
    for (const expected of [
      "--check-workflows",
      "ProjectV2Workflow",
      "`Pull request linked to issue`",
      "`Auto-close issue`",
      "`Item reopened`",
      "`Auto-add sub-issues to project`",
    ]) {
      assert.ok(readme.includes(expected), `README should mention ${expected}`);
    }
  });

  it("starter CLAUDE.md describes branch names via branches.* settings", () => {
    const claudeMd = readRepoFile(
      REPO_ROOT,
      "templates",
      "caller-repo",
      "CLAUDE.md",
    );
    assert.match(claudeMd, /branches\.\*/);
    assert.match(claudeMd, /branches\.projectBase/);
    assert.match(claudeMd, /統合 PR は人間がレビューしてマージします/);
  });

  it("project-decomposer prompt keeps the default branch and mentions branches.projectBase", () => {
    const prompt = readRepoFile(REPO_ROOT, "prompts", "project-decomposer.md");
    assert.ok(prompt.includes("ai/project-<親Issue番号>"));
    assert.ok(prompt.includes("branches.projectBase"));
  });

  it("provides task-spec.en.md in caller-repo ISSUE_TEMPLATE with matching front matter and 5 sections, and documents i18n in README & starter CLAUDE.md (#315)", () => {
    const enTemplate = readRepoFile(
      CALLER_GITHUB_DIR,
      "ISSUE_TEMPLATE",
      "task-spec.en.md",
    );
    assert.match(enTemplate, /^---\n[\s\S]*?\n---/);
    for (const fmKey of [
      "name:",
      "about:",
      "title:",
      "labels:",
      "assignees:",
    ]) {
      assert.ok(enTemplate.includes(fmKey), `missing front matter ${fmKey}`);
    }
    assert.ok(enTemplate.includes("<!-- ai-spec-generated -->"));
    assert.match(enTemplate, /^## 1\.\s+Overview/m);
    assert.match(enTemplate, /^## 2\.\s+Investigation/m);
    assert.match(enTemplate, /^## 3\.\s+Acceptance Criteria/m);
    assert.match(enTemplate, /^## 4\.\s+Test Plan/m);
    assert.match(enTemplate, /^## 5\.\s+Initial Risk Rationale/m);
    assert.match(enTemplate, /^- \[ \] /m);

    const starterClaude = readRepoFile(
      REPO_ROOT,
      "templates",
      "caller-repo",
      "CLAUDE.md",
    );
    assert.ok(starterClaude.includes("Claude の出力言語"));
    assert.ok(starterClaude.includes("language"));

    const readme = readRepoFile(REPO_ROOT, "README.md");
    assert.ok(readme.includes("templates/github/en/**"));
    assert.ok(
      readme.includes(
        "templates/caller-repo/.github/ISSUE_TEMPLATE/task-spec.en.md",
      ),
    );
    assert.ok(readme.includes("bodyTemplatePath"));
  });
});

describe("repository slug consistency (mamepon-developers/toheros)", () => {
  const legacyRepoName = ["ai", "loop", "workflows"].join("-");
  const engineRepoSlug = "mamepon-developers/toheros";
  const pinLogic = new WorkflowPinLogic();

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

  it("points all 9 starter and self-hosted caller workflows to mamepon-developers/toheros in sync", () => {
    const callerWorkflowsDir = join(CALLER_GITHUB_DIR, "workflows");
    const selfWorkflowsDir = join(REPO_ROOT, ".github", "workflows");
    const callerFiles = readdirSync(callerWorkflowsDir)
      .filter((f) => f.endsWith(".yml"))
      .sort();
    assert.equal(callerFiles.length, 9);
    const tagToCommitSha = loadGitTagCommitMap();

    for (const file of callerFiles) {
      const starterContent = readFileSync(
        join(callerWorkflowsDir, file),
        "utf8",
      );
      const selfContent = readFileSync(join(selfWorkflowsDir, file), "utf8");
      assert.equal(
        selfContent,
        starterContent,
        `self-hosted ${file} should match starter template`,
      );

      const verified = pinLogic.verifyPins(
        starterContent,
        engineRepoSlug,
        tagToCommitSha,
      );
      assert.equal(
        verified.success,
        true,
        `${file} must pin ${engineRepoSlug} to @<40-char SHA> # vX.Y.Z matching tag^{commit} (${verified.success ? "" : verified.message})`,
      );

      const doc = parseWorkflowYaml(starterContent);
      const jobIds = Object.keys(doc.jobs ?? {});
      assert.equal(
        jobIds.length,
        1,
        `${file} must have a single call-* job without resolve-config (got ${jobIds.join(", ")})`,
      );
      assert.match(jobIds[0] ?? "", /^call-/);
      const callJob = doc.jobs?.[jobIds[0] ?? ""];
      assert.equal(
        callJob?.needs,
        undefined,
        `${file} call job must not declare needs`,
      );

      for (const removed of [
        "resolve-config",
        "orchestrator-ref",
        "orchestrator-repo",
        "orchestratorRepo",
        "vars.ORCHESTRATOR_REPO",
      ]) {
        assert.equal(
          starterContent.includes(removed),
          false,
          `${file} must not contain deprecated ${removed}`,
        );
      }
      assert.equal(
        starterContent.includes(legacyRepoName),
        false,
        `${file} must not reference legacy repository name`,
      );
    }

    const selfConfig = JSON.parse(
      readFileSync(join(REPO_ROOT, ".github", "toheros.config.json"), "utf8"),
    ) as Record<string, unknown>;
    const starterConfig = JSON.parse(
      readFileSync(join(CALLER_GITHUB_DIR, "toheros.config.json"), "utf8"),
    ) as Record<string, unknown>;
    assert.equal("orchestratorRepo" in selfConfig, false);
    assert.equal("orchestratorRepo" in starterConfig, false);
  });

  it("removes orchestrator-repo and orchestrator-ref inputs across all 9 reusable-*.yml workflows", () => {
    const selfWorkflowsDir = join(REPO_ROOT, ".github", "workflows");
    const reusableFiles = readdirSync(selfWorkflowsDir)
      .filter((f) => f.startsWith("reusable-") && f.endsWith(".yml"))
      .sort();
    assert.equal(reusableFiles.length, 9);

    for (const file of reusableFiles) {
      const content = readFileSync(join(selfWorkflowsDir, file), "utf8");
      const doc = parseWorkflowYaml(content);
      const inputs =
        (
          doc.on?.workflow_call as
            | { inputs?: Record<string, unknown> }
            | undefined
        )?.inputs ?? {};
      assert.equal(
        "orchestrator-repo" in inputs,
        false,
        `${file} must not declare orchestrator-repo input`,
      );
      assert.equal(
        "orchestrator-ref" in inputs,
        false,
        `${file} must not declare orchestrator-ref input`,
      );
      assert.equal(content.includes("orchestrator-repo"), false);
      assert.equal(content.includes("orchestrator-ref"), false);
      assert.equal(
        content.includes(legacyRepoName),
        false,
        `${file} must not reference legacy repository name`,
      );
    }
  });

  it("fetches tags in test.yml and verifies SHA === vX.Y.Z^{commit} across all 18 caller workflows", () => {
    const testWorkflow = readFileSync(
      join(REPO_ROOT, ".github", "workflows", "test.yml"),
      "utf8",
    );
    const testDoc = parseWorkflowYaml(testWorkflow);
    const checkoutStep = (testDoc.jobs?.test?.steps ?? []).find((s) =>
      (s.uses ?? "").startsWith("actions/checkout@"),
    );
    assert.ok(checkoutStep, "test.yml must have an actions/checkout step");
    const fetchDepth = String(checkoutStep.with?.["fetch-depth"] ?? "");
    const fetchTags = String(checkoutStep.with?.["fetch-tags"] ?? "");
    assert.ok(
      fetchDepth === "0" || fetchTags === "true",
      "test.yml checkout must fetch git tags (fetch-depth: 0 or fetch-tags: true)",
    );

    const tagToCommitSha = loadGitTagCommitMap();
    const callerWorkflowsDir = join(CALLER_GITHUB_DIR, "workflows");
    const selfWorkflowsDir = join(REPO_ROOT, ".github", "workflows");
    const callerFiles = readdirSync(callerWorkflowsDir)
      .filter((f) => f.endsWith(".yml"))
      .sort();

    const targets = [
      ...callerFiles.map((f) => ({
        label: `.github/workflows/${f}`,
        path: join(selfWorkflowsDir, f),
      })),
      ...callerFiles.map((f) => ({
        label: `templates/caller-repo/.github/workflows/${f}`,
        path: join(callerWorkflowsDir, f),
      })),
    ];
    assert.equal(targets.length, 18);

    for (const target of targets) {
      const yaml = readFileSync(target.path, "utf8");
      const res = pinLogic.verifyPins(yaml, engineRepoSlug, tagToCommitSha);
      assert.equal(
        res.success,
        true,
        `${target.label}: ${res.success ? "" : res.message}`,
      );
      if (!res.success) continue;
      assert.equal(
        res.data?.length,
        1,
        `${target.label} must have 1 engine uses`,
      );
      const pin = res.data?.[0];
      assert.ok(pin);
      assert.equal(
        pin.ref.getValue(),
        tagToCommitSha.get(pin.tag.getValue()),
        `${target.label}: SHA must equal ${pin.tag.getValue()}^{commit}`,
      );
    }
  });

  it("fails verification when a referenced release tag does not exist or its commit SHA mismatches", () => {
    const tagToCommitSha = loadGitTagCommitMap();
    const sample = readFileSync(
      join(REPO_ROOT, ".github", "workflows", "implementer.yml"),
      "utf8",
    );

    // 1. タグ未取得・未存在
    assert.equal(
      pinLogic.verifyPins(sample, engineRepoSlug, new Map()).success,
      false,
    );
    const missingTagYaml = sample.replace(/# v\d+\.\d+\.\d+/, "# v999.99.99");
    assert.equal(
      pinLogic.verifyPins(missingTagYaml, engineRepoSlug, tagToCommitSha)
        .success,
      false,
    );

    // 2. SHA 不一致
    const wrongShaYaml = sample.replace(
      /@[0-9a-f]{40} # v/,
      `@${"0".repeat(40)} # v`,
    );
    assert.equal(
      pinLogic.verifyPins(wrongShaYaml, engineRepoSlug, tagToCommitSha).success,
      false,
    );
  });
});

describe("kanban-sync concurrency (#423)", () => {
  const selfWorkflowsDir = join(REPO_ROOT, ".github", "workflows");
  const callerWorkflow = readRepoFile(selfWorkflowsDir, "kanban-sync.yml");
  const starterWorkflow = readRepoFile(
    CALLER_GITHUB_DIR,
    "workflows",
    "kanban-sync.yml",
  );
  const reusableWorkflow = readRepoFile(
    selfWorkflowsDir,
    "reusable-kanban-sync.yml",
  );
  const activeLines = (yml: string): string[] =>
    yml
      .split("\n")
      .map((l) => l.replace(/\r$/, ""))
      .filter((l) => !/^\s*#/.test(l));

  it("keeps the self-hosted and starter kanban-sync.yml identical", () => {
    assert.equal(callerWorkflow, starterWorkflow);
  });

  it("does not declare concurrency in the caller kanban-sync.yml so skipped non-target label runs cannot cancel an in-flight sync", () => {
    for (const yml of [callerWorkflow, starterWorkflow]) {
      const lines = activeLines(yml);
      assert.equal(
        lines.some((l) => /^\s*concurrency:/.test(l)),
        false,
        "caller workflow must not declare workflow- or job-level concurrency",
      );
      assert.equal(
        lines.some((l) => /cancel-in-progress:/.test(l)),
        false,
      );
    }
  });

  it("still filters the caller job to status:/impact:/severity: labels and closed events", () => {
    for (const label of ["status:", "impact:", "severity:"])
      assert.ok(
        callerWorkflow.includes(
          `startsWith(github.event.label.name, '${label}')`,
        ),
        `caller job if: should include ${label}`,
      );
    assert.ok(callerWorkflow.includes("github.event.action == 'closed'"));
  });

  it("collapses consecutive target-label syncs per Issue via job-level concurrency in reusable-kanban-sync.yml", () => {
    const lines = activeLines(reusableWorkflow);
    const jobsIdx = lines.findIndex((l) => /^jobs:\s*$/.test(l));
    assert.ok(jobsIdx >= 0, "jobs: section exists");
    assert.equal(
      lines.slice(0, jobsIdx).some((l) => /^concurrency:/.test(l)),
      false,
      "reusable workflow must not declare workflow-level concurrency",
    );
    const jobLines = lines.slice(jobsIdx);
    const syncIdx = jobLines.findIndex((l) => /^ {2}sync-kanban:\s*$/.test(l));
    assert.ok(syncIdx >= 0, "sync-kanban job exists");
    const stepsIdx = jobLines.findIndex(
      (l, i) => i > syncIdx && /^ {4}steps:\s*$/.test(l),
    );
    const jobHeader = jobLines.slice(syncIdx, stepsIdx).join("\n");
    assert.match(
      jobHeader,
      /^ {4}concurrency:\n {6}group: toheros-\$\{\{ github\.repository \}\}-issue-\$\{\{ inputs\.issue-number \}\}\n {6}cancel-in-progress: false$/m,
    );
  });
});

describe("starter workflows security posture (#444)", () => {
  const dir = join(CALLER_GITHUB_DIR, "workflows");
  const files = readdirSync(dir).filter((f) => f.endsWith(".yml"));

  it("covers all 9 starter workflows", () => {
    assert.equal(files.length, 9);
  });

  for (const f of files) {
    const text = readRepoFile(dir, f);
    it(`${f}: does not use privileged triggers (pull_request_target / issue_comment / workflow_run)`, () => {
      assert.doesNotMatch(
        text,
        /^\s*(pull_request_target|issue_comment|workflow_run)\s*:/m,
      );
    });
    it(`${f}: declares least-privilege top-level permissions (no write except id-token)`, () => {
      const m = /^permissions:\n((?: {2}.+\n)+)/m.exec(text);
      assert.ok(m, "top-level permissions block is required");
      const writes = m[1]
        .split("\n")
        .filter((l) => /:\s*write\s*$/.test(l))
        .map((l) => l.trim());
      assert.ok(
        writes.every((l) => l === "id-token: write"),
        `unexpected write permissions: ${writes.join(", ")}`,
      );
      assert.match(m[1], /contents:\s*read/);
    });
    it(`${f}: never interpolates \${{ }} expressions inside run: scripts`, () => {
      const lines = text.split("\n");
      lines.forEach((line, i) => {
        if (/^\s*run:/.test(line))
          assert.doesNotMatch(
            `${line}\n${lines.slice(i + 1, i + 6).join("\n")}`,
            /\$\{\{\s*github\.event\./,
          );
      });
    });
  }

  it("README が toheros.config.json・旧名フォールバック・private 運用の置換手順を記載している", () => {
    const readme = readRepoFile(REPO_ROOT, "README.md");
    for (const expected of [
      ".github/toheros.config.json",
      "旧名 `.github/toheros.config.json` も後方互換で読み込まれます",
      "で変数化できません",
    ]) {
      assert.ok(readme.includes(expected), `README should mention ${expected}`);
    }
  });

  it("README が v2 の SHA 固定・自動更新・Prepare 専用 OIDC を案内し、廃止語を含まない", () => {
    for (const name of ["README.md", "README.en.md"]) {
      const readme = readRepoFile(REPO_ROOT, name);
      assert.ok(readme.includes("@<40"), name);
      assert.ok(readme.includes("# vX.Y.Z"), name);
      assert.ok(readme.includes("Renovate"), name);
      assert.ok(readme.includes("Dependabot"), name);
      assert.ok(readme.includes("toheros-engine-ref"), name);
      for (const removed of [
        "orchestrator-ref",
        "orchestrator-repo",
        "orchestratorRepo",
        "resolve-config",
      ]) {
        assert.ok(
          !readme.includes(removed),
          `${name} must not mention ${removed}`,
        );
      }
    }
  });

  it("導入先 CLAUDE.md が toheros.config.json と private 運用の置換手順を記載している", () => {
    const doc = readRepoFile(
      REPO_ROOT,
      "templates",
      "caller-repo",
      "CLAUDE.md",
    );
    assert.ok(doc.includes(".github/toheros.config.json"));
    assert.ok(!doc.includes("toheros.config.json の"));
    assert.ok(doc.includes("`uses:`"));
    assert.ok(doc.includes("toheros-engine-ref"));
    assert.ok(doc.includes("Renovate"));
    assert.ok(doc.includes("Dependabot"));
    assert.ok(doc.includes("# vX.Y.Z"));
    for (const removed of [
      "orchestrator-ref",
      "orchestrator-repo",
      "orchestratorRepo",
      "resolve-config",
    ]) {
      assert.ok(
        !doc.includes(removed),
        `CLAUDE.md must not mention ${removed}`,
      );
    }
  });
});

describe("language-neutral starter templates (#790)", () => {
  function walkFiles(dir: string): string[] {
    return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
      const fullPath = join(dir, entry.name);
      return entry.isDirectory() ? walkFiles(fullPath) : [fullPath];
    });
  }

  it("keeps starter toheros.config.json free of Node/pnpm defaults while normalizing cleanly", () => {
    const raw = readRepoFile(CALLER_GITHUB_DIR, "toheros.config.json");
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    assert.equal("nodeVersion" in parsed, false);
    assert.equal(parsed.packageManager, "");
    const config = normalizeConfig(parseConfigJson(raw, "starter config"));
    assert.equal(config.packageManager, "");
    assert.deepEqual(config.commands, {
      setup: "",
      install: "",
      lint: "",
      typecheck: "",
      build: "",
      test: "",
      smokeTest: "bash .github/scripts/smoke-test.sh",
    });
    for (const nodeGlob of [
      "package.json",
      "pnpm-lock.yaml",
      "package-lock.json",
    ]) {
      assert.equal(
        config.guardrails.protectedGlobs.includes(nodeGlob),
        false,
        `starter protectedGlobs should not preset ${nodeGlob}`,
      );
    }
  });

  it("keeps starter CLAUDE.md, smoke-test.sh, and all localized task-spec templates free of pnpm / nodeVersion / npm", () => {
    const claudeMd = readRepoFile(
      REPO_ROOT,
      "templates",
      "caller-repo",
      "CLAUDE.md",
    );
    for (const cmdKey of [
      "commands.lint",
      "commands.typecheck",
      "commands.build",
      "commands.test",
    ]) {
      assert.ok(
        claudeMd.includes(cmdKey),
        `starter CLAUDE.md should reference ${cmdKey}`,
      );
    }

    const smokeTestPath = join(CALLER_GITHUB_DIR, "scripts", "smoke-test.sh");
    execFileSync("bash", ["-n", smokeTestPath], { cwd: REPO_ROOT });

    const callerRepoFiles = walkFiles(
      join(REPO_ROOT, "templates", "caller-repo"),
    ).filter((file) => !file.endsWith("setup-board.sh"));
    const localeCallerFiles = readdirSync(
      join(REPO_ROOT, "templates", "locales"),
      { withFileTypes: true },
    )
      .filter((entry) => entry.isDirectory())
      .flatMap((entry) =>
        walkFiles(
          join(REPO_ROOT, "templates", "locales", entry.name, "caller-repo"),
        ),
      );

    for (const file of [...callerRepoFiles, ...localeCallerFiles]) {
      const content = readFileSync(file, "utf8");
      assert.doesNotMatch(
        content,
        /pnpm|nodeVersion|npm /i,
        `${file} should be language-neutral`,
      );
    }
  });

  it("documents packageManager as an optional Node.js setting in README.md and README.en.md", () => {
    const readmeJa = readRepoFile(REPO_ROOT, "README.md");
    const readmeEn = readRepoFile(REPO_ROOT, "README.en.md");
    assert.match(readmeJa, /Node\.js プロジェクト向けの任意項目/);
    assert.match(readmeJa, /"packageManager": ""/);
    assert.match(readmeEn, /optional setting for Node\.js projects/);
    assert.match(readmeEn, /"packageManager": ""/);
  });
});

describe("README 第4章の 4 層分類と設定リファレンス", () => {
  const readme = readRepoFile(REPO_ROOT, "README.md");

  it("4 層分類・Prepare → Decide → Think → Apply が記載されている", () => {
    assert.match(readme, /4 つの層（1 \/ 2 \/ 3 \/ 4）/);
    assert.match(readme, /3\. ディシジョンモデルでやるべき機能/);
    assert.match(readme, /4\. Claude（生成・編集）でやるべき機能/);
    assert.match(readme, /`Prepare → Decide → Think → Apply`/);
  });

  it("ディシジョン系の役割キーと guardrails.decision.enabled が設定リファレンスにある", () => {
    for (const key of [
      "specDecider",
      "implementDecider",
      "reviseDecider",
      "reviewJudge",
    ]) {
      assert.ok(readme.includes(`"${key}": "haiku"`), key);
    }
    assert.match(readme, /"decision": \{\s*"enabled": true/);
  });

  it("スターター設定は decision 未指定でも既定で有効になる", () => {
    const cfg = normalizeConfig(
      parseConfigJson(
        readRepoFile(CALLER_GITHUB_DIR, "toheros.config.json"),
        "starter config",
      ),
    );
    assert.equal(cfg.guardrails.decision.enabled, true);
  });
});
