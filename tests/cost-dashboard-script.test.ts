import "reflect-metadata";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { runInNewContext } from "node:vm";
import { parseClaudeUsageLine } from "../core/entities/utility/ClaudeUsageLine.ts";
import {
  CountVo,
  FlagVo,
  IssueNumber,
  PullRequestNumber,
  TextVo,
} from "../core/entities/vo/index.ts";
import { getExpectedStarterFileTextAsync } from "../scripts/build-caller-templates.mjs";
import { BranchLogic } from "../src/logic/implement/BranchLogic.ts";
import {
  COST_DASHBOARD_SCRIPT,
  COST_DASHBOARD_STYLE,
} from "../src/logic/implement/CostDashboardClientAssets.ts";
import { CostDashboardLogic } from "../src/logic/implement/CostDashboardLogic.ts";
import { CostDashboardRenderLogic } from "../src/logic/implement/CostDashboardRenderLogic.ts";
import { ensureGeneratedStarters } from "./helpers/generated-starters.ts";

const { childDir: GENERATED_CHILD_DIR } = await ensureGeneratedStarters();
const SELF_SCRIPT_PATH = join(
  import.meta.dirname,
  "..",
  ".github",
  "scripts",
  "cost-dashboard.sh",
);
const TEMPLATE_SCRIPT_PATH = join(
  GENERATED_CHILD_DIR,
  ".github",
  "scripts",
  "cost-dashboard.sh",
);

function extractNodeHeredoc(source: string): string {
  const match = source.match(
    /node --input-type=module <<'EOF'\n([\s\S]*?)\nEOF\n/,
  );
  assert.ok(match, "node heredoc block should exist");
  return match[1];
}

describe("cost-dashboard.sh (.github & caller-repo template)", () => {
  it("keeps .github/scripts/cost-dashboard.sh and templates/caller-repo/.github/scripts/cost-dashboard.sh identical, executable, and syntactically valid", async () => {
    const selfSrc = readFileSync(SELF_SCRIPT_PATH, "utf8");
    const tmplSrc = readFileSync(TEMPLATE_SCRIPT_PATH, "utf8");
    assert.equal(
      selfSrc,
      await getExpectedStarterFileTextAsync(
        "toheros",
        ".github/scripts/cost-dashboard.sh",
      ),
    );
    assert.equal(
      tmplSrc,
      await getExpectedStarterFileTextAsync(
        "child",
        ".github/scripts/cost-dashboard.sh",
      ),
    );
    assert.notEqual(statSync(SELF_SCRIPT_PATH).mode & 0o111, 0);
    assert.notEqual(statSync(TEMPLATE_SCRIPT_PATH).mode & 0o111, 0);

    execFileSync("bash", ["-n", SELF_SCRIPT_PATH]);
    const dir = mkdtempSync(join(tmpdir(), "cost-dashboard-syntax-"));
    try {
      const mjsPath = join(dir, "dashboard.mjs");
      writeFileSync(mjsPath, extractNodeHeredoc(selfSrc), "utf8");
      execFileSync(process.execPath, ["--check", mjsPath]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }

    for (const nonClaudeWf of [
      "board-sync.yml",
      "pr-auto-merge.yml",
      "kanban-sync.yml",
      "auto-merge-gate3.yml",
    ]) {
      assert.ok(
        selfSrc.includes(`"${nonClaudeWf}"`),
        `cost-dashboard.sh NON_CLAUDE_WORKFLOW_FILES must include ${nonClaudeWf}`,
      );
    }

    const gitignore = readFileSync(
      join(import.meta.dirname, "..", ".gitignore"),
      "utf8",
    );
    assert.match(gitignore, /^\.cache\/$/m);
  });

  it("runs standalone in an isolated caller repo with mock gh, caches completed runs incrementally, supports --from/--to/--days/--project/--issue/--no-open, and matches CostDashboardLogic + CostDashboardRenderLogic byte-for-byte", () => {
    const dir = mkdtempSync(join(tmpdir(), "cost-dashboard-e2e-"));
    try {
      // Set up an isolated caller-repo directory with NO node_modules / src / core
      const callerDir = join(dir, "caller");
      const scriptsDir = join(callerDir, ".github", "scripts");
      mkdirSync(scriptsDir, { recursive: true });
      const standaloneScript = join(scriptsDir, "cost-dashboard.sh");
      copyFileSync(TEMPLATE_SCRIPT_PATH, standaloneScript);
      chmodSync(standaloneScript, 0o755);
      writeFileSync(
        join(callerDir, ".github", "toheros.config.json"),
        JSON.stringify({
          branches: {
            projectBase: "feature/base-issue-{{ISSUE_NUMBER}}",
            issue: "feature/issue-{{ISSUE_NUMBER}}",
            childIssue: "feature/issue-{{ISSUE_NUMBER}}",
          },
        }),
        "utf8",
      );

      const binDir = join(dir, "bin");
      mkdirSync(binDir, { recursive: true });
      const statePath = join(dir, "fixture-state.json");
      const callsLogPath = join(dir, "gh-calls.log");
      const openedLogPath = join(dir, "opened.txt");

      const mockOpener = join(binDir, "mock-open");
      writeFileSync(
        mockOpener,
        `#!/usr/bin/env node
const fs = require("node:fs");
fs.writeFileSync(${JSON.stringify(openedLogPath)}, process.argv.slice(2).join("\\n"), "utf8");
`,
        { mode: 0o755 },
      );

      const mockGh = join(binDir, "gh");
      writeFileSync(
        mockGh,
        `#!/usr/bin/env node
const fs = require("node:fs");
const args = process.argv.slice(2);
fs.appendFileSync(${JSON.stringify(callsLogPath)}, args.join(" ") + "\\n", "utf8");
const state = JSON.parse(fs.readFileSync(${JSON.stringify(statePath)}, "utf8"));

if (args[0] === "repo" && args[1] === "view") {
  process.stdout.write("acme/widget\\n");
  process.exit(0);
}
if (args[0] === "api" && args[1] === "graphql") {
  const payload = JSON.parse(fs.readFileSync(0, "utf8"));
  const q = payload.query || "";
  if (q.includes("checkRuns")) {
    const ids = payload.variables?.ids || [];
    const nodes = ids.map((nid) => {
      const r = state.runs.find((x) => x.node_id === nid);
      if (!r) return null;
      return {
        databaseId: r.id,
        checkSuite: {
          checkRuns: {
            nodes: (state.jobs[String(r.id)] || []).map((j) => ({
              databaseId: j.id,
              name: j.name,
              conclusion: j.conclusion.toUpperCase(),
            })),
          },
        },
      };
    });
    process.stdout.write(JSON.stringify({ data: { nodes } }));
    process.exit(0);
  }
  if (q.includes("issueOrPullRequest")) {
    const repoObj = {};
    const re = /i(\\d+):\\s*issueOrPullRequest\\(number:\\s*(\\d+)\\)/g;
    let m;
    while ((m = re.exec(q)) !== null) {
      const num = Number(m[2]);
      repoObj["i" + m[1]] = state.issues[String(num)] || null;
    }
    process.stdout.write(JSON.stringify({ data: { repository: repoObj } }));
    process.exit(0);
  }
  if (q.includes("issues(states:")) {
    process.stdout.write(JSON.stringify({
      data: {
        repository: {
          issues: {
            pageInfo: { hasNextPage: false, endCursor: null },
            nodes: [],
          },
        },
      },
    }));
    process.exit(0);
  }
  if (q.includes("pullRequests(")) {
    process.stdout.write(JSON.stringify({
      data: {
        repository: {
          pullRequests: {
            pageInfo: { hasNextPage: false, endCursor: null },
            nodes: state.pullRequests || [],
          },
        },
      },
    }));
    process.exit(0);
  }
}
if (args[0] === "api") {
  const ep = args[1] || "";
  if (ep.includes("/actions/workflows?")) {
    process.stdout.write(JSON.stringify({ workflows: state.workflows }));
    process.exit(0);
  }
  const wfMatch = /\\/actions\\/workflows\\/(\\d+)\\/runs\\?([^#]+)/.exec(ep);
  if (wfMatch) {
    const wfId = Number(wfMatch[1]);
    const params = new URLSearchParams(wfMatch[2]);
    const st = params.get("status");
    const page = Number(params.get("page") || "1");
    if (page > 1) {
      process.stdout.write(JSON.stringify({ workflow_runs: [] }));
      process.exit(0);
    }
    const created = params.get("created") || "";
    const [wStart, wEnd] = created.split("..");
    const runs = state.runs.filter((r) => {
      if (r.workflow_id !== wfId) return false;
      if (st && r.conclusion !== st) return false;
      const d = r.created_at.slice(0, 10);
      if (wStart && d < wStart) return false;
      if (wEnd && d > wEnd) return false;
      return true;
    });
    process.stdout.write(JSON.stringify({ total_count: runs.length, workflow_runs: runs }));
    process.exit(0);
  }
  const jobLogMatch = /\\/actions\\/jobs\\/(\\d+)\\/logs$/.exec(ep);
  if (jobLogMatch) {
    process.stdout.write(state.logs[jobLogMatch[1]] || "");
    process.exit(0);
  }
}
process.stderr.write("Unhandled mock gh args: " + JSON.stringify(args) + "\\n");
process.exit(2);
`,
        { mode: 0o755 },
      );

      const today = new Date().toISOString().slice(0, 10);
      const evilTitle = `<script>alert("xss")</script> & "a,b"`;
      const baseState = {
        workflows: [
          {
            id: 1,
            name: "AI Project Decomposer",
            path: ".github/workflows/issue-decompose-project.yml",
          },
          {
            id: 2,
            name: "AI Implementer",
            path: ".github/workflows/issue-implement.yml",
          },
          {
            id: 3,
            name: "AI Review Gate",
            path: ".github/workflows/pr-review.yml",
          },
          {
            id: 4,
            name: "Release Deploy, Verify & Autonomous Loop",
            path: ".github/workflows/release-deploy.yml",
          },
          {
            id: 5,
            name: "Kanban Label Sync",
            path: ".github/workflows/board-sync.yml",
          },
        ],
        runs: [
          // Historical old run (>60 days ago, outside January window, included in --project 10 / --issue 11 lifecycle)
          {
            id: 100,
            node_id: "WFR_100",
            workflow_id: 1,
            name: "AI Project Decomposer",
            status: "completed",
            conclusion: "success",
            created_at: `${today.slice(0, 4)}-01-05T10:00:00Z`,
            head_branch: "develop",
          },
          // New-format child issue run on 2026-01-10
          {
            id: 101,
            node_id: "WFR_101",
            workflow_id: 2,
            name: "AI Implementer",
            status: "completed",
            conclusion: "success",
            created_at: "2026-01-10T12:00:00Z",
            head_branch: "develop",
          },
          // Legacy head_branch integration PR review run on 2026-01-11
          {
            id: 102,
            node_id: "WFR_102",
            workflow_id: 3,
            name: "AI Review Gate",
            status: "completed",
            conclusion: "success",
            created_at: "2026-01-11T08:00:00Z",
            head_branch: "feature/base-issue-10",
          },
          // Standalone issue run on today (for --days 7 check)
          {
            id: 103,
            node_id: "WFR_103",
            workflow_id: 2,
            name: "AI Implementer",
            status: "completed",
            conclusion: "success",
            created_at: `${today}T03:00:00Z`,
            head_branch: "feature/issue-20",
          },
          // In-progress run (must NOT be cached)
          {
            id: 104,
            node_id: "WFR_104",
            workflow_id: 2,
            name: "AI Implementer",
            status: "in_progress",
            conclusion: "success",
            created_at: "2026-01-11T09:00:00Z",
            head_branch: "feature/issue-20",
          },
        ],
        jobs: {
          "100": [
            {
              id: 1001,
              name: "call-project-decomposer / Project Task Decomposer",
              conclusion: "success",
            },
          ],
          "101": [
            {
              id: 1010,
              name: "call-implementer / Prepare (Gate 1)",
              conclusion: "success",
            },
            {
              id: 1011,
              name: "call-implementer / Think (Claude Agent)",
              conclusion: "success",
            },
            {
              id: 1012,
              name: "call-implementer / Apply",
              conclusion: "success",
            },
          ],
          "102": [
            {
              id: 1021,
              name: "call-review-gate / Think",
              conclusion: "success",
            },
          ],
          "103": [
            {
              id: 1031,
              name: "call-implementer / Think",
              conclusion: "success",
            },
          ],
        } as Record<
          string,
          Array<{ id: number; name: string; conclusion: string }>
        >,
        logs: {
          // Legacy issues-triggered log without issue= on line, resolved via STAGE_ISSUE_NUMBER
          "1001": [
            "2026-01-05T10:00:01Z   STAGE_ISSUE_NUMBER: 10",
            "2026-01-05T10:01:00Z [claude-usage] prompt=project-decomposer.md total_cost_usd=0.5 num_turns=3 duration_ms=5000 input_tokens=100 output_tokens=200 cache_creation_input_tokens=50 cache_read_input_tokens=150",
          ].join("\n"),
          "1011":
            "2026-01-10T12:01:00Z [claude-usage] prompt=implementer.md total_cost_usd=1.25 num_turns=6 duration_ms=9000 input_tokens=200 output_tokens=400 cache_creation_input_tokens=100 cache_read_input_tokens=700 stage=Implement model=sonnet effort=high issue=11 parent_issue=10\n",
          "1021":
            "2026-01-11T08:00:30Z [claude-usage] prompt=review-judge.md total_cost_usd=0.25 num_turns=1 duration_ms=2000 input_tokens=50 output_tokens=80 cache_creation_input_tokens=0 cache_read_input_tokens=150\n",
          "1031": `${today}T03:01:00Z [claude-usage] prompt=implementer.md total_cost_usd=0.75 num_turns=4 input_tokens=80 output_tokens=120 stage=Implement issue=20\n`,
        } as Record<string, string>,
        issues: {
          "10": {
            number: 10,
            title: "Project Alpha",
            state: "CLOSED",
            closedAt: "2026-01-11T10:05:00Z",
            parent: null,
            subIssues: {
              totalCount: 1,
              nodes: [
                {
                  number: 11,
                  title: evilTitle,
                  state: "CLOSED",
                  closedAt: "2026-01-10T14:05:00Z",
                },
              ],
            },
          },
          "11": {
            number: 11,
            title: evilTitle,
            state: "CLOSED",
            closedAt: "2026-01-10T14:05:00Z",
            parent: {
              number: 10,
              title: "Project Alpha",
              state: "CLOSED",
              closedAt: "2026-01-11T10:05:00Z",
            },
            subIssues: { totalCount: 0, nodes: [] },
          },
          "20": {
            number: 20,
            title: "Standalone Fix",
            state: "OPEN",
            closedAt: null,
            parent: null,
            subIssues: { totalCount: 0, nodes: [] },
          },
        },
        pullRequests: [
          {
            number: 501,
            createdAt: "2026-01-10T13:00:00Z",
            updatedAt: "2026-01-10T14:00:00Z",
            mergedAt: "2026-01-10T14:00:00Z",
            headRefName: "feature/issue-11",
            additions: 120,
            deletions: 30,
            author: { login: "toheros", __typename: "Bot" },
            mergedBy: { login: "toheros", __typename: "Bot" },
            labels: { nodes: [{ name: "AI" }] },
            reviews: {
              nodes: [
                {
                  author: { login: "alice", __typename: "User" },
                  state: "APPROVED",
                },
              ],
            },
            commits: {
              nodes: [
                {
                  commit: {
                    oid: "c11",
                    committedDate: "2026-01-10T12:55:00Z",
                    author: {
                      name: "toheros[bot]",
                      email: "toheros[bot]@users.noreply.github.com",
                      user: { login: "toheros[bot]", __typename: "User" },
                    },
                  },
                },
              ],
            },
          },
          {
            number: 502,
            createdAt: "2026-01-11T09:00:00Z",
            updatedAt: "2026-01-11T10:00:00Z",
            mergedAt: "2026-01-11T10:00:00Z",
            headRefName: "feature/base-issue-10",
            additions: 120,
            deletions: 30,
            author: { login: "toheros", __typename: "Bot" },
            mergedBy: { login: "alice", __typename: "User" },
            labels: { nodes: [] },
            reviews: { nodes: [] },
            commits: {
              nodes: [
                {
                  commit: {
                    oid: "c11",
                    committedDate: "2026-01-10T12:55:00Z",
                    author: {
                      name: "toheros[bot]",
                      email: "toheros[bot]@users.noreply.github.com",
                      user: { login: "toheros[bot]", __typename: "User" },
                    },
                  },
                },
                {
                  commit: {
                    oid: "c12",
                    committedDate: "2026-01-11T08:50:00Z",
                    author: {
                      name: "Alice",
                      email: "alice@example.com",
                      user: { login: "alice", __typename: "User" },
                    },
                  },
                },
              ],
            },
          },
        ],
      };
      writeFileSync(statePath, JSON.stringify(baseState), "utf8");

      const env = {
        ...process.env,
        PATH: `${binDir}:${process.env.PATH ?? ""}`,
        TOHEROS_BROWSER_OPENER: mockOpener,
      };

      const runScript = (scriptArgs: string[]) =>
        spawnSync(
          "bash",
          [standaloneScript, "--role", "child", ...scriptArgs],
          {
            cwd: callerDir,
            encoding: "utf8",
            env,
          },
        );

      // 1. --from / --to with --no-open --no-predict: fetches runs in range, skips Prepare/Apply & deploy-and-loop & kanban-sync, does NOT open browser
      const r1 = runScript([
        "--from",
        "2026-01-10",
        "--to",
        "2026-01-15",
        "--no-predict",
        "--no-open",
      ]);
      assert.equal(r1.status, 0, r1.stderr);
      assert.equal(
        existsSync(openedLogPath),
        false,
        "--no-open must not invoke browser opener",
      );

      const cacheDir = join(callerDir, ".cache", "toheros-cost");
      const cacheJsonl = readFileSync(join(cacheDir, "runs.jsonl"), "utf8");
      const cachedIds = cacheJsonl
        .trim()
        .split("\n")
        .map((l) => JSON.parse(l).runId);
      assert.deepEqual(
        cachedIds,
        [101, 102],
        "only completed runs in window are cached (in_progress 104 excluded)",
      );

      const firstCalls = readFileSync(callsLogPath, "utf8");
      assert.ok(firstCalls.includes("/actions/jobs/1011/logs"));
      assert.ok(firstCalls.includes("/actions/jobs/1021/logs"));
      assert.ok(
        !firstCalls.includes("/actions/jobs/1010/logs"),
        "Prepare job logs must not be fetched",
      );
      assert.ok(
        !firstCalls.includes("/actions/jobs/1012/logs"),
        "Apply job logs must not be fetched",
      );

      // Verify byte-for-byte equivalence with TypeScript CostDashboardLogic + CostDashboardRenderLogic!
      const tsLogic = new CostDashboardLogic(new BranchLogic());
      const tsRender = new CostDashboardRenderLogic();
      const mustParse = (l: string) => {
        const rec = parseClaudeUsageLine(l);
        assert.ok(rec);
        return rec;
      };
      const expectedResult = tsLogic.aggregate({
        runs: [
          {
            runId: new CountVo(101),
            createdAt: new TextVo("2026-01-10T12:00:00Z"),
            headBranch: new TextVo("develop"),
            workflowName: new TextVo("AI Implementer"),
            records: [
              mustParse(
                "[claude-usage] prompt=implementer.md total_cost_usd=1.25 num_turns=6 duration_ms=9000 input_tokens=200 output_tokens=400 cache_creation_input_tokens=100 cache_read_input_tokens=700 stage=Implement model=sonnet effort=high issue=11 parent_issue=10",
              ),
            ],
          },
          {
            runId: new CountVo(102),
            createdAt: new TextVo("2026-01-11T08:00:00Z"),
            headBranch: new TextVo("feature/base-issue-10"),
            workflowName: new TextVo("AI Review Gate"),
            records: [
              mustParse(
                "[claude-usage] prompt=review-judge.md total_cost_usd=0.25 num_turns=1 duration_ms=2000 input_tokens=50 output_tokens=80 cache_creation_input_tokens=0 cache_read_input_tokens=150",
              ),
            ],
          },
        ],
        relations: [
          {
            issueNumber: new IssueNumber(11),
            parentIssueNumber: new IssueNumber(10),
          },
          { issueNumber: new IssueNumber(10), parentIssueNumber: null },
        ],
        branchPatterns: {
          projectBase: new TextVo("feature/base-issue-{{ISSUE_NUMBER}}"),
          issue: new TextVo("feature/issue-{{ISSUE_NUMBER}}"),
          childIssue: new TextVo("feature/issue-{{ISSUE_NUMBER}}"),
        },
        filter: {
          from: new TextVo("2026-01-10"),
          to: new TextVo("2026-01-15"),
        },
        pullRequests: [
          {
            number: new PullRequestNumber(501),
            createdAt: new TextVo("2026-01-10T13:00:00Z"),
            mergedAt: new TextVo("2026-01-10T14:00:00Z"),
            headBranch: new TextVo("feature/issue-11"),
            additions: new CountVo(120),
            deletions: new CountVo(30),
            isAiAuthor: new FlagVo(true),
            hasAiCommit: new FlagVo(true),
            hasHumanCommit: new FlagVo(false),
            hasHumanReview: new FlagVo(true),
            commits: [
              {
                oid: new TextVo("c11"),
                committedAt: new TextVo("2026-01-10T12:55:00Z"),
                isAiAuthor: new FlagVo(true),
              },
            ],
          },
          {
            number: new PullRequestNumber(502),
            createdAt: new TextVo("2026-01-11T09:00:00Z"),
            mergedAt: new TextVo("2026-01-11T10:00:00Z"),
            headBranch: new TextVo("feature/base-issue-10"),
            additions: new CountVo(120),
            deletions: new CountVo(30),
            isAiAuthor: new FlagVo(true),
            hasAiCommit: new FlagVo(true),
            hasHumanCommit: new FlagVo(true),
            hasHumanReview: new FlagVo(true),
            commits: [
              {
                oid: new TextVo("c11"),
                committedAt: new TextVo("2026-01-10T12:55:00Z"),
                isAiAuthor: new FlagVo(true),
              },
              {
                oid: new TextVo("c12"),
                committedAt: new TextVo("2026-01-11T08:50:00Z"),
                isAiAuthor: new FlagVo(false),
              },
            ],
          },
        ],
        issueStates: [
          {
            issueNumber: new IssueNumber(10),
            isClosed: new FlagVo(true),
            closedAt: new TextVo("2026-01-11T10:05:00Z"),
            isProject: new FlagVo(true),
          },
          {
            issueNumber: new IssueNumber(11),
            isClosed: new FlagVo(true),
            closedAt: new TextVo("2026-01-10T14:05:00Z"),
            isProject: new FlagVo(false),
          },
        ],
      });
      const expectedTitles = new Map<number, string>([
        [10, "Project Alpha"],
        [11, evilTitle],
      ]);

      assert.equal(
        readFileSync(join(cacheDir, "cost-dashboard.json"), "utf8"),
        `${JSON.stringify(JSON.parse(tsRender.renderJson(expectedResult)), null, 2)}\n`,
      );
      assert.equal(
        readFileSync(join(cacheDir, "cost-dashboard.csv"), "utf8"),
        tsRender.renderCsv(expectedResult, expectedTitles),
      );
      assert.equal(
        readFileSync(join(cacheDir, "cost-dashboard.html"), "utf8"),
        tsRender.renderHtml(expectedResult, expectedTitles, "acme/widget"),
      );

      // 2. Differential cache check + default browser open: add 1 new completed run (105), re-run WITHOUT --no-open
      writeFileSync(callsLogPath, "", "utf8");
      baseState.runs.push({
        id: 105,
        node_id: "WFR_105",
        workflow_id: 3,
        name: "AI Review Gate",
        status: "completed",
        conclusion: "success",
        created_at: "2026-01-12T08:00:00Z",
        head_branch: "feature/issue-11",
      });
      baseState.jobs["105"] = [
        { id: 1051, name: "call-review-gate / Think", conclusion: "success" },
      ];
      baseState.logs["1051"] =
        "2026-01-12T08:00:30Z [claude-usage] prompt=review-judge.md total_cost_usd=0.3 num_turns=1\n";
      writeFileSync(statePath, JSON.stringify(baseState), "utf8");

      const r2 = runScript([
        "--from",
        "2026-01-10",
        "--to",
        "2026-01-15",
        "--no-predict",
      ]);
      assert.equal(r2.status, 0, r2.stderr);
      const secondCalls = readFileSync(callsLogPath, "utf8");
      assert.ok(
        !secondCalls.includes("/actions/jobs/1011/logs") &&
          !secondCalls.includes("/actions/jobs/1021/logs"),
        "cached runs 101 and 102 must NOT re-fetch logs",
      );
      assert.ok(
        secondCalls.includes("/actions/jobs/1051/logs"),
        "new run 105 must be fetched incrementally",
      );
      assert.equal(
        realpathSync(readFileSync(openedLogPath, "utf8").trim()),
        realpathSync(join(cacheDir, "cost-dashboard.html")),
        "default invocation (without --no-open) opens the generated HTML file",
      );
      const json2 = JSON.parse(
        readFileSync(join(cacheDir, "cost-dashboard.json"), "utf8"),
      );
      assert.equal(json2.totals.totalCostUsd, 1.8);

      // 3. --days 7 (with default prediction enabled): aggregates run 103 on today = $0.75
      const rDays = runScript(["--days", "7", "--no-open"]);
      assert.equal(rDays.status, 0, rDays.stderr);
      const jsonDays = JSON.parse(
        readFileSync(join(cacheDir, "cost-dashboard.json"), "utf8"),
      );
      assert.equal(jsonDays.totals.totalCostUsd, 0.75);
      assert.deepEqual(
        jsonDays.standaloneIssues.map(
          (i: { issueNumber: number }) => i.issueNumber,
        ),
        [20],
      );

      // 4. --project 10: ignores date filter and aggregates full lifecycle of Project #10 (100=$0.5 + 101=$1.25 + 102=$0.25 + 105=$0.3 = $2.3)
      // Pre-seed run 100 into cache even if older than 90d to verify >90d local cache retention!
      const existingCacheLines = readFileSync(
        join(cacheDir, "runs.jsonl"),
        "utf8",
      ).trim();
      writeFileSync(
        join(cacheDir, "runs.jsonl"),
        `${JSON.stringify({
          repo: "acme/widget",
          runId: 99,
          createdAt: "2024-06-01T10:00:00Z",
          headBranch: "develop",
          workflowName: "AI Project Decomposer",
          lines: [
            "[claude-usage] prompt=project-decomposer.md total_cost_usd=0.5 num_turns=3 issue=10",
          ],
        })}\n${existingCacheLines}\n`,
        "utf8",
      );

      const rProj = runScript(["--project", "10", "--no-open"]);
      assert.equal(rProj.status, 0, rProj.stderr);
      const jsonProj = JSON.parse(
        readFileSync(join(cacheDir, "cost-dashboard.json"), "utf8"),
      );
      // 99 ($0.5) + 101 ($1.25) + 102 ($0.25) + 105 ($0.3) (+ 100 if within 90d window)
      assert.ok(jsonProj.projects.length === 1);
      assert.equal(jsonProj.projects[0].projectNumber, 10);
      assert.ok(jsonProj.totals.totalCostUsd >= 2.3);

      // 5. --issue 11: lifecycle total for child issue #11 only (101=$1.25 + 105=$0.3 = $1.55)
      const rIssue = runScript(["--issue", "11", "--no-predict", "--no-open"]);
      assert.equal(rIssue.status, 0, rIssue.stderr);
      const jsonIssue = JSON.parse(
        readFileSync(join(cacheDir, "cost-dashboard.json"), "utf8"),
      );
      assert.equal(jsonIssue.totals.totalCostUsd, 1.55);

      // 6. Invalid option exits non-zero
      const rBad = runScript(["--days", "0", "--no-open"]);
      assert.notEqual(rBad.status, 0);

      // 7. Omitting --role or passing invalid --role exits non-zero with usage on stderr, while --role parent works
      for (const badRoleArgs of [
        ["--days", "7", "--no-open"],
        ["--role"],
        ["--role", "invalid", "--days", "7", "--no-open"],
        ["--role=invalid", "--days", "7", "--no-open"],
      ]) {
        const badRun = spawnSync("bash", [standaloneScript, ...badRoleArgs], {
          cwd: callerDir,
          encoding: "utf8",
          env,
        });
        assert.notEqual(badRun.status, 0);
        assert.match(
          badRun.stderr,
          /Usage: cost-dashboard\.sh --role <parent\|child>/,
        );
      }
      const rParent = spawnSync(
        "bash",
        [standaloneScript, "--role", "parent", "--days", "7", "--no-open"],
        { cwd: callerDir, encoding: "utf8", env },
      );
      assert.equal(rParent.status, 0, rParent.stderr);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("keeps client CSS/JS assets (COST_DASHBOARD_STYLE & COST_DASHBOARD_SCRIPT) in sync with standalone cost-dashboard.sh", () => {
    const selfSrc = readFileSync(SELF_SCRIPT_PATH, "utf8");
    const heredoc = extractNodeHeredoc(selfSrc);
    const styleMatch = heredoc.match(/var COST_DASHBOARD_STYLE = `[\s\S]*?`;/);
    const scriptMatch = heredoc.match(
      /var COST_DASHBOARD_SCRIPT = `[\s\S]*?`;/,
    );
    assert.ok(
      styleMatch,
      "COST_DASHBOARD_STYLE declaration must exist in bundled cost-dashboard.sh",
    );
    assert.ok(
      scriptMatch,
      "COST_DASHBOARD_SCRIPT declaration must exist in bundled cost-dashboard.sh",
    );
    const evaluated = runInNewContext(
      `${styleMatch[0]}\n${scriptMatch[0]}\n({ style: COST_DASHBOARD_STYLE, script: COST_DASHBOARD_SCRIPT })`,
    ) as { style: string; script: string };
    assert.equal(
      evaluated.style,
      COST_DASHBOARD_STYLE,
      "Bundled COST_DASHBOARD_STYLE must match CostDashboardClientAssets.ts byte-for-byte",
    );
    assert.equal(
      evaluated.script,
      COST_DASHBOARD_SCRIPT,
      "Bundled COST_DASHBOARD_SCRIPT must match CostDashboardClientAssets.ts byte-for-byte",
    );
    assert.ok(
      heredoc.includes("var CostDashboardLogic = class"),
      "CostDashboardLogic class must be bundled directly without hand-written JS duplication",
    );
    assert.ok(
      heredoc.includes("var CostDashboardRenderLogic = class"),
      "CostDashboardRenderLogic class must be bundled directly without hand-written JS duplication",
    );
    assert.ok(
      !heredoc.includes("function aggregate("),
      "hand-written duplicate function aggregate() must not remain in cost-dashboard.sh",
    );
  });
});
