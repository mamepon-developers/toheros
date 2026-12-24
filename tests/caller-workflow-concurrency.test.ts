import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { getExpectedStarterFileText } from "../scripts/build-caller-templates.mjs";
import { ensureGeneratedStarters } from "./helpers/generated-starters.ts";
import {
  parseWorkflowYaml,
  type YamlObject,
} from "./helpers/workflow-yaml-parser.ts";

const REPO_ROOT = join(import.meta.dirname, "..");
const { childDir: GENERATED_CHILD_DIR } = await ensureGeneratedStarters();
const SELF_WORKFLOWS_DIR = join(REPO_ROOT, ".github", "workflows");
const STARTER_WORKFLOWS_DIR = join(GENERATED_CHILD_DIR, ".github", "workflows");
const gha = (inner: string) => `${"$"}{{ ${inner} }}`;

const EXPECTED_CALLER_FILES = [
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

const CALLER_TO_REUSABLE: Readonly<
  Record<(typeof EXPECTED_CALLER_FILES)[number], string>
> = {
  "board-sync.yml": "reusable-board-sync.yml",
  "issue-decompose-project.yml": "reusable-issue-decompose-project.yml",
  "issue-implement.yml": "reusable-issue-implement.yml",
  "issue-write-spec.yml": "reusable-issue-write-spec.yml",
  "pr-auto-merge.yml": "reusable-pr-auto-merge.yml",
  "pr-review.yml": "reusable-pr-review.yml",
  "pr-revise.yml": "reusable-pr-revise.yml",
  "release-deploy.yml": "reusable-release-deploy.yml",
  "release-promote.yml": "reusable-release-promote.yml",
};

type ConcurrencySpec = {
  readonly group?: string;
  readonly "cancel-in-progress"?: boolean;
};

type ParsedJob = {
  readonly if?: string;
  readonly uses?: string;
  readonly needs?: string | readonly string[];
  readonly concurrency?: ConcurrencySpec;
};

function activeYamlLines(src: string): readonly string[] {
  return src
    .split("\n")
    .map((line) => line.replace(/\r$/, ""))
    .filter((line) => !/^\s*#/.test(line));
}

function parseRawWorkflow(src: string): {
  readonly raw: YamlObject;
  readonly jobs: Readonly<Record<string, ParsedJob>>;
} {
  const raw = parseWorkflowYaml(src) as unknown as YamlObject;
  return {
    raw,
    jobs: (raw.jobs ?? {}) as unknown as Readonly<Record<string, ParsedJob>>,
  };
}

describe("呼び出し側ワークフロー 18 本の concurrency 除去と単一ロック構造検証 (#735)", () => {
  it("スターター 9 本と self-hosted 9 本の計 18 本すべてが完全一致し、ワークフローレベル・ジョブレベルの concurrency を一切持たない", () => {
    const starterFiles = readdirSync(STARTER_WORKFLOWS_DIR)
      .filter((f) => f.endsWith(".yml"))
      .sort();
    assert.deepEqual(starterFiles, [...EXPECTED_CALLER_FILES]);

    const targets = [
      ...EXPECTED_CALLER_FILES.map((file) => ({
        label: `.github/workflows/${file}`,
        file,
        path: join(SELF_WORKFLOWS_DIR, file),
      })),
      ...EXPECTED_CALLER_FILES.map((file) => ({
        label: `templates/caller-repo/child/.github/workflows/${file}`,
        file,
        path: join(STARTER_WORKFLOWS_DIR, file),
      })),
    ];
    assert.equal(targets.length, 18);

    for (const file of EXPECTED_CALLER_FILES) {
      const rel = `.github/workflows/${file}`;
      const selfSrc = readFileSync(join(SELF_WORKFLOWS_DIR, file), "utf8");
      const starterSrc = readFileSync(
        join(STARTER_WORKFLOWS_DIR, file),
        "utf8",
      );
      assert.equal(
        selfSrc,
        getExpectedStarterFileText("toheros", rel),
        `.github/workflows/${file} must match generated caller template output`,
      );
      assert.equal(
        starterSrc,
        getExpectedStarterFileText("child", rel),
        `generated child ${rel} must match generated caller template output`,
      );
    }

    for (const target of targets) {
      const src = readFileSync(target.path, "utf8");
      const lines = activeYamlLines(src);
      assert.equal(
        lines.some((line) => /^\s*concurrency\s*:/.test(line)),
        false,
        `${target.label} must not declare concurrency on any active YAML line`,
      );
      assert.equal(
        lines.some((line) => /\bcancel-in-progress\s*:/.test(line)),
        false,
        `${target.label} must not declare cancel-in-progress on any active YAML line`,
      );

      const { raw, jobs } = parseRawWorkflow(src);
      assert.equal(
        "concurrency" in raw,
        false,
        `${target.label} must not have workflow-level concurrency`,
      );
      const jobEntries = Object.entries(jobs);
      assert.equal(
        jobEntries.length,
        1,
        `${target.label} must contain a single caller job`,
      );
      for (const [jobId, job] of jobEntries) {
        assert.equal(
          job.concurrency,
          undefined,
          `${target.label} job "${jobId}" must not have job-level concurrency`,
        );
      }
    }
  });

  it("呼び出し側 9 本それぞれが対応する reusable-*.yml に接続し、排他制御が reusable 側の単一ロック（cancel-in-progress: false）へ集約されている", () => {
    const issueKey = `toheros-${gha("github.repository")}-issue-${gha("inputs.issue-number")}`;
    const prepareKey = gha("needs.prepare.outputs.lock-key");
    const resolveKey = gha("needs.resolve-lock.outputs.lock-key");
    const deployKey = `toheros-${gha("github.repository")}-deploy`;

    const expectedLockGroups: Readonly<
      Record<(typeof EXPECTED_CALLER_FILES)[number], readonly string[]>
    > = {
      "release-promote.yml": [
        `${prepareKey}-think`,
        prepareKey,
        `toheros-${gha("github.repository")}-issue-${gha("needs.apply.outputs.parent-issue-number")}`,
      ],
      "pr-auto-merge.yml": [
        resolveKey,
        `toheros-${gha("github.repository")}-issue-${gha("needs.auto-merge-gate3.outputs.parent-issue-number")}`,
      ],
      "release-deploy.yml": [deployKey, deployKey],
      "issue-implement.yml": [
        `${prepareKey}-decide`,
        `${prepareKey}-think`,
        prepareKey,
      ],
      "board-sync.yml": [
        issueKey,
        `toheros-${gha("github.repository")}-issue-${gha("needs.sync-kanban.outputs.parent-issue-number")}`,
      ],
      "issue-decompose-project.yml": [issueKey],
      "pr-review.yml": [`${resolveKey}-think`, resolveKey],
      "pr-revise.yml": [
        `${prepareKey}-decide`,
        `${prepareKey}-think`,
        prepareKey,
      ],
      "issue-write-spec.yml": [issueKey],
    };

    for (const callerFile of EXPECTED_CALLER_FILES) {
      const callerSrc = readFileSync(
        join(SELF_WORKFLOWS_DIR, callerFile),
        "utf8",
      );
      const { jobs: callerJobs } = parseRawWorkflow(callerSrc);
      const callerJob = Object.values(callerJobs)[0];
      assert.ok(callerJob?.uses, `${callerFile} must declare uses`);

      const expectedReusable = CALLER_TO_REUSABLE[callerFile];
      assert.ok(
        callerJob.uses.includes(`.github/workflows/${expectedReusable}@`),
        `${callerFile} must call ${expectedReusable} (got ${callerJob.uses})`,
      );

      const reusableSrc = readFileSync(
        join(SELF_WORKFLOWS_DIR, expectedReusable),
        "utf8",
      );
      const { raw: reusableRaw, jobs: reusableJobs } =
        parseRawWorkflow(reusableSrc);
      assert.equal(
        "concurrency" in reusableRaw,
        false,
        `${expectedReusable} must not have workflow-level concurrency`,
      );

      const lockedJobs = Object.entries(reusableJobs).filter(
        ([, job]) => job.concurrency !== undefined,
      );
      for (const [jobId, job] of lockedJobs) {
        assert.equal(
          job.concurrency?.["cancel-in-progress"],
          false,
          `${expectedReusable} job "${jobId}" must use cancel-in-progress: false`,
        );
      }

      const actualGroups = lockedJobs.map(
        ([, job]) => job.concurrency?.group ?? "",
      );
      assert.deepEqual(
        actualGroups,
        [...expectedLockGroups[callerFile]],
        `${expectedReusable} lock groups mismatch`,
      );
    }
  });

  it("pr-revise.yml・release-promote.yml が一次ノイズ抑止の author_association if: を維持し、Collaborator Permission API を最終信頼境界として明記している", () => {
    for (const file of ["release-promote.yml", "pr-revise.yml"] as const) {
      for (const dir of [SELF_WORKFLOWS_DIR, STARTER_WORKFLOWS_DIR]) {
        const src = readFileSync(join(dir, file), "utf8");
        const { jobs } = parseRawWorkflow(src);
        const callerJob = Object.values(jobs)[0];
        assert.match(
          callerJob?.if ?? "",
          /contains\(fromJSON\('\["OWNER","MEMBER","COLLABORATOR"\]'\),\s*github\.event\.review\.author_association\)/,
          `${file} must retain author_association primary filter in if:`,
        );
        assert.match(
          src,
          /一次フィルタ/,
          `${file} comment must clarify that author_association is a primary filter`,
        );
        assert.match(
          src,
          /Collaborator Permission API/,
          `${file} comment must document Collaborator Permission API as the final trust boundary`,
        );
      }
    }
  });
});
