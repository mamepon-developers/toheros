import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { getExpectedStarterFileText } from "../scripts/build-caller-templates.mjs";
import { WorkflowPinLogic } from "../src/logic/implement/WorkflowPinLogic.ts";
import {
  DEFAULT_CONFIG,
  normalizeConfig,
  type PartialAiLoopConfig,
  parseConfigJson,
} from "./helpers/di-policy-adapters.ts";
import { ensureGeneratedStarters } from "./helpers/generated-starters.ts";
import { parseWorkflowYaml } from "./helpers/workflow-yaml-parser.ts";

const REPO_ROOT = join(import.meta.dirname, "..");
const { parentDir: GENERATED_PARENT_DIR, childDir: GENERATED_CHILD_DIR } =
  await ensureGeneratedStarters();
const CALLER_GITHUB_DIR = join(GENERATED_CHILD_DIR, ".github");
const CALLER_PARENT_GITHUB_DIR = join(GENERATED_PARENT_DIR, ".github");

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

describe("templates/caller-repo starter pr-review.yml", () => {
  const workflow = readRepoFile(
    CALLER_GITHUB_DIR,
    "workflows",
    "pr-review.yml",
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

describe("templates/caller-repo starter issue-write-spec.yml", () => {
  const workflow = readRepoFile(
    CALLER_GITHUB_DIR,
    "workflows",
    "issue-write-spec.yml",
  );
  const selfWorkflow = readRepoFile(
    REPO_ROOT,
    ".github",
    "workflows",
    "issue-write-spec.yml",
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

  it("self-hosted .github/workflows/issue-write-spec.yml omits opened and matches starter trigger", () => {
    assert.match(selfWorkflow, /types:\s*\[labeled\]/);
    assert.doesNotMatch(selfWorkflow, /\bopened\b/);
    assert.equal(
      selfWorkflow,
      getExpectedStarterFileText(
        "toheros",
        ".github/workflows/issue-write-spec.yml",
      ),
    );
    assert.equal(
      workflow,
      getExpectedStarterFileText(
        "child",
        ".github/workflows/issue-write-spec.yml",
      ),
    );
  });
});

describe("branch naming / PR template documentation", () => {
  it("starter CLAUDE.md describes branch names via branches.* settings", () => {
    const claudeMd = readRepoFile(GENERATED_CHILD_DIR, "CLAUDE.md");
    assert.match(claudeMd, /branches\.\*/);
    assert.match(claudeMd, /branches\.projectBase/);
    assert.match(claudeMd, /統合 PR は人間がレビューしてマージします/);
  });

  it("project-decomposer prompt keeps the default branch and mentions branches.projectBase", () => {
    const prompt = readRepoFile(REPO_ROOT, "prompts", "project-decomposer.md");
    assert.ok(prompt.includes("ai/project-<親Issue番号>"));
    assert.ok(prompt.includes("branches.projectBase"));
  });

  it("provides task-spec.en.md in caller-repo ISSUE_TEMPLATE with matching front matter and 5 sections, and documents i18n in starter CLAUDE.md (#315)", () => {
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

    const starterClaude = readRepoFile(GENERATED_CHILD_DIR, "CLAUDE.md");
    assert.ok(starterClaude.includes("Claude の出力言語"));
    assert.ok(starterClaude.includes("language"));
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
        getExpectedStarterFileText("toheros", `.github/workflows/${file}`),
        `self-hosted ${file} should match generated template output`,
      );
      assert.equal(
        starterContent,
        getExpectedStarterFileText("child", `.github/workflows/${file}`),
        `starter ${file} should match generated template output`,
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

  it("removes orchestrator-repo and orchestrator-ref inputs across all 10 reusable-*.yml workflows", () => {
    const selfWorkflowsDir = join(REPO_ROOT, ".github", "workflows");
    const reusableFiles = readdirSync(selfWorkflowsDir)
      .filter((f) => f.startsWith("reusable-") && f.endsWith(".yml"))
      .sort();
    assert.equal(reusableFiles.length, 10);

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
        label: `templates/caller-repo/child/.github/workflows/${f}`,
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
      join(REPO_ROOT, ".github", "workflows", "issue-implement.yml"),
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
  const callerWorkflow = readRepoFile(selfWorkflowsDir, "board-sync.yml");
  const starterWorkflow = readRepoFile(
    CALLER_GITHUB_DIR,
    "workflows",
    "board-sync.yml",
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

  it("keeps the self-hosted and starter board-sync.yml identical", () => {
    assert.equal(
      callerWorkflow,
      getExpectedStarterFileText("toheros", ".github/workflows/board-sync.yml"),
    );
    assert.equal(
      starterWorkflow,
      getExpectedStarterFileText("child", ".github/workflows/board-sync.yml"),
    );
  });

  it("does not declare concurrency in the caller board-sync.yml so skipped non-target label runs cannot cancel an in-flight sync", () => {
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
      assert.doesNotMatch(text, /^\s*(pull_request_target|issue_comment)\s*:/m);
      if (f === "pr-auto-merge.yml" || f === "pr-revise.yml") {
        // Gate 3 の CI 完了再評価（#937）および RevisePr の CI 失敗自己修正（#938）のみ workflow_run: completed を許可するが、fork 除外と自己再帰防止を必須とする。
        assert.match(
          text,
          /github\.event\.workflow_run\.head_repository\.full_name == github\.repository/,
        );
        assert.match(
          text,
          /github\.event\.workflow_run\.name != github\.workflow/,
        );
      } else {
        assert.doesNotMatch(text, /^\s*workflow_run\s*:/m);
      }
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

  it("導入先 CLAUDE.md が toheros.config.json と private 運用の置換手順を記載している", () => {
    const doc = readRepoFile(GENERATED_CHILD_DIR, "CLAUDE.md");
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
      smokeTest: "bash .github/scripts/smoke-test.sh --role child",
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
    const claudeMd = readRepoFile(GENERATED_CHILD_DIR, "CLAUDE.md");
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
});

describe("スターター設定の decision 既定値", () => {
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

describe("templates/caller-repo {parent,child} starter split (#1222)", () => {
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

  it("keeps all 9 workflows including issue-decompose-project.yml in child and 4 workflows in parent", () => {
    const childWorkflows = readdirSync(join(CALLER_GITHUB_DIR, "workflows"))
      .filter((f) => f.endsWith(".yml"))
      .sort();
    assert.equal(childWorkflows.length, 9);
    assert.ok(childWorkflows.includes("issue-decompose-project.yml"));
    assert.ok(childWorkflows.includes("issue-write-spec.yml"));

    const parentWorkflows = readdirSync(
      join(CALLER_PARENT_GITHUB_DIR, "workflows"),
    )
      .filter((f) => f.endsWith(".yml"))
      .sort();
    assert.deepEqual(parentWorkflows, [
      "board-sync.yml",
      "issue-decompose-group.yml",
      "issue-decompose-project.yml",
      "issue-write-spec.yml",
    ]);
  });

  it("pins parent workflows to 40-char SHA + # vX.Y.Z and keeps shared workflows identical to child", () => {
    const tagToCommitSha = loadGitTagCommitMap();
    for (const file of ["board-sync.yml", "issue-write-spec.yml"] as const) {
      const childYaml = readRepoFile(CALLER_GITHUB_DIR, "workflows", file);
      const parentYaml = readRepoFile(
        CALLER_PARENT_GITHUB_DIR,
        "workflows",
        file,
      );
      assert.equal(
        parentYaml,
        getExpectedStarterFileText("parent", `.github/workflows/${file}`),
        `parent ${file} must match generated caller template output`,
      );
      assert.equal(
        childYaml,
        getExpectedStarterFileText("child", `.github/workflows/${file}`),
        `child ${file} must match generated caller template output`,
      );
    }
    for (const file of [
      "board-sync.yml",
      "issue-decompose-group.yml",
      "issue-decompose-project.yml",
      "issue-write-spec.yml",
    ] as const) {
      const parentYaml = readRepoFile(
        CALLER_PARENT_GITHUB_DIR,
        "workflows",
        file,
      );
      const verified = pinLogic.verifyPins(
        parentYaml,
        engineRepoSlug,
        tagToCommitSha,
      );
      assert.equal(
        verified.success,
        true,
        `parent ${file}: ${verified.success ? "" : verified.message}`,
      );
    }
  });

  it("includes workflow_dispatch parent inputs in parent board-sync.yml (#1256)", () => {
    const y = readRepoFile(
      CALLER_PARENT_GITHUB_DIR,
      "workflows",
      "board-sync.yml",
    );
    assert.match(y, /parent_issue_number:[\s\S]*parent_repository:/);
  });
});
