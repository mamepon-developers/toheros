import "reflect-metadata";
import assert from "node:assert/strict";
import { execFile, execFileSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

import type { IGitHubHttpClient } from "../core/entities/utility/index.ts";
import {
  AutoMergeGate3OutcomeVo,
  BranchName,
  CountVo,
  FlagVo,
  Gate3ReasonCodeVo,
  IssueNumber,
  ItemStateVo,
  KanbanStatus,
  LabelName,
  PromoteReleaseOutcomeVo,
  PromoteReleasePrepareOutcomeVo,
  RepositorySlug,
  TextVo,
} from "../core/entities/vo/index.ts";
import { DI_TYPES } from "../src/DITypes.ts";
import {
  buildApplyContainer,
  createContainer,
  runWorkflowStage,
} from "../src/di.config.ts";
import type { IAutoMergeGate3Handler } from "../src/handler/interfaces/IAutoMergeGate3Handler.ts";
import type { IDeployAndDiscoverHandler } from "../src/handler/interfaces/IDeployAndDiscoverHandler.ts";
import type { IPromoteReleaseHandler } from "../src/handler/interfaces/IPromoteReleaseHandler.ts";
import type { IActionOutputPresenter } from "../src/presenter/interfaces/IActionOutputPresenter.ts";
import type { IWorkflowContextLoader } from "../src/router/interfaces/IWorkflowContextLoader.ts";
import type { IWorkflowRouter } from "../src/router/interfaces/IWorkflowRouter.ts";
import {
  expandLocalCompositeSteps,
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

import {
  createMockActionOutputPresenter,
  createMockAutoMergeGate3Handler,
  createMockDeployAndDiscoverHandler,
  createMockPromoteReleaseHandler,
  createMockWorkflowContextLoader,
} from "./helpers/mocks.ts";

describe("Cross-Repo advance-parent workflow & token scope (#1117)", () => {
  it("prepare-trusted-stage expands GitHub App token repositories to same-owner repositories.children / parents with single-repo fallback", () => {
    const actionRaw = readFileSync(
      join(
        REPO_ROOT,
        ".github",
        "actions",
        "prepare-trusted-stage",
        "action.yml",
      ),
      "utf8",
    );
    const parsed = parseWorkflowYaml(actionRaw) as YamlObject;
    const steps = ((parsed.runs as YamlObject)?.steps ?? []) as Array<{
      id?: string;
      if?: string;
      uses?: string;
      run?: string;
      "continue-on-error"?: unknown;
      with?: Record<string, unknown>;
    }>;
    const scopeStep = steps.find((s) => s.id === "token-repos");
    const appTokenStep = steps.find((s) => s.id === "app-token");
    const fallbackStep = steps.find((s) => s.id === "app-token-self");
    assert.ok(scopeStep?.run, "token-repos step must exist");
    assert.ok(appTokenStep, "app-token step must exist");
    assert.ok(fallbackStep, "app-token-self fallback step must exist");
    assert.match(
      String(appTokenStep["continue-on-error"] ?? ""),
      /steps\.token-repos\.outputs\.has-related == 'true'/,
    );
    assert.match(
      String(fallbackStep.if ?? ""),
      /steps\.app-token\.outcome == 'failure'/,
    );

    const dir = mkdtempSync(join(tmpdir(), "toheros-token-scope-"));
    try {
      linkSourceEngine(dir);
      const defaultConfigDir = join(dir, "default-branch-config");
      mkdirSync(join(defaultConfigDir, ".github"), { recursive: true });
      const out1 = join(dir, "out1.txt");
      writeFileSync(out1, "", "utf8");
      execFileSync("bash", ["-c", scopeStep.run], {
        cwd: dir,
        env: {
          ...process.env,
          RUNNER_TEMP: dir,
          CALLER_OWNER: "my-org",
          CALLER_REPOSITORY: "my-org/parent-repo",
          EVENT_REPO_NAME: "",
          EXPLICIT_REPOS: "",
          DEFAULT_CONFIG_DIR: defaultConfigDir,
          CONFIG_PATH: ".github/toheros.config.json",
          GITHUB_OUTPUT: out1,
        },
      });
      assert.equal(
        readFileSync(out1, "utf8").trim(),
        "repositories=parent-repo\nself-repository=parent-repo\nhas-related=false",
      );

      writeFileSync(
        join(defaultConfigDir, ".github", "toheros.config.json"),
        JSON.stringify({
          repositories: {
            children: [
              { slug: "my-org/child-a" },
              { slug: "MY-ORG/child-b" },
              { slug: "my-org/CHILD-A" },
              { slug: "other-org/external-repo" },
            ],
            parents: [{ slug: "my-org/umbrella-repo" }],
          },
        }),
        "utf8",
      );
      const out2 = join(dir, "out2.txt");
      writeFileSync(out2, "", "utf8");
      execFileSync("bash", ["-c", scopeStep.run], {
        cwd: dir,
        env: {
          ...process.env,
          RUNNER_TEMP: dir,
          CALLER_OWNER: "my-org",
          CALLER_REPOSITORY: "my-org/parent-repo",
          EVENT_REPO_NAME: "parent-repo",
          EXPLICIT_REPOS: "parent-repo",
          DEFAULT_CONFIG_DIR: defaultConfigDir,
          CONFIG_PATH: ".github/toheros.config.json",
          GITHUB_OUTPUT: out2,
        },
      });
      assert.equal(
        readFileSync(out2, "utf8").trim(),
        "repositories=parent-repo,child-a,child-b,umbrella-repo\nself-repository=parent-repo\nhas-related=true",
      );

      // Explicit custom repositories override is respected without related expansion
      const out3 = join(dir, "out3.txt");
      writeFileSync(out3, "", "utf8");
      execFileSync("bash", ["-c", scopeStep.run], {
        cwd: dir,
        env: {
          ...process.env,
          RUNNER_TEMP: dir,
          CALLER_OWNER: "my-org",
          CALLER_REPOSITORY: "my-org/parent-repo",
          EVENT_REPO_NAME: "parent-repo",
          EXPLICIT_REPOS: "custom-only",
          DEFAULT_CONFIG_DIR: defaultConfigDir,
          CONFIG_PATH: ".github/toheros.config.json",
          GITHUB_OUTPUT: out3,
        },
      });
      assert.equal(
        readFileSync(out3, "utf8").trim(),
        "repositories=custom-only\nself-repository=parent-repo\nhas-related=false",
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  describe("token-repos は既定ブランチ側の設定のみを読む (#1172)", () => {
    type ActionStep = {
      id?: string;
      uses?: string;
      run?: string;
      env?: Record<string, unknown>;
      with?: Record<string, unknown>;
    };
    const loadSteps = (): ActionStep[] => {
      const parsed = parseWorkflowYaml(
        readFileSync(
          join(
            REPO_ROOT,
            ".github",
            "actions",
            "prepare-trusted-stage",
            "action.yml",
          ),
          "utf8",
        ),
      ) as YamlObject;
      return ((parsed.runs as YamlObject)?.steps ?? []) as ActionStep[];
    };

    /** token-repos を実行し、GITHUB_OUTPUT の内容を返す */
    const runScope = (opts: {
      defaultConfig?: string | null;
      prConfig?: string | null;
      explicit?: string;
      outcome?: string;
    }): string => {
      const scopeRun = loadSteps().find((s) => s.id === "token-repos")?.run;
      assert.ok(scopeRun, "token-repos step must exist");
      const dir = mkdtempSync(join(tmpdir(), "toheros-token-scope-pr-"));
      try {
        linkSourceEngine(dir);
        const defaultDir = join(dir, ".toheros-default-config");
        const prDir = join(dir, "caller");
        mkdirSync(join(defaultDir, ".github"), { recursive: true });
        mkdirSync(join(prDir, ".github"), { recursive: true });
        if (opts.defaultConfig != null) {
          writeFileSync(
            join(defaultDir, ".github", "toheros.config.json"),
            opts.defaultConfig,
            "utf8",
          );
        }
        if (opts.prConfig != null) {
          writeFileSync(
            join(prDir, ".github", "toheros.config.json"),
            opts.prConfig,
            "utf8",
          );
        }
        const out = join(dir, "out.txt");
        writeFileSync(out, "", "utf8");
        execFileSync("bash", ["-c", scopeRun], {
          cwd: prDir,
          env: {
            ...process.env,
            RUNNER_TEMP: dir,
            CALLER_OWNER: "my-org",
            CALLER_REPOSITORY: "my-org/parent-repo",
            EVENT_REPO_NAME: "parent-repo",
            EXPLICIT_REPOS: opts.explicit ?? "parent-repo",
            DEFAULT_CONFIG_DIR: defaultDir,
            DEFAULT_CONFIG_OUTCOME: opts.outcome ?? "success",
            CONFIG_PATH: ".github/toheros.config.json",
            GITHUB_OUTPUT: out,
          },
        });
        return readFileSync(out, "utf8").trim();
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    };

    const baseConfig = JSON.stringify({
      repositories: { children: [{ slug: "my-org/child-a" }] },
    });

    it("PR 側が evil-repo を追加しても repositories に含まれない", () => {
      const out = runScope({
        defaultConfig: baseConfig,
        prConfig: JSON.stringify({
          repositories: {
            children: [
              { slug: "my-org/child-a" },
              { slug: "my-org/evil-repo" },
            ],
          },
        }),
      });
      assert.equal(
        out,
        "repositories=parent-repo,child-a\nself-repository=parent-repo\nhas-related=true",
      );
      assert.doesNotMatch(out, /evil-repo/);
    });

    it("PR 側が repositories を空にしても削除しても既定ブランチのスコープが維持される", () => {
      const expected =
        "repositories=parent-repo,child-a\nself-repository=parent-repo\nhas-related=true";
      for (const prConfig of [
        JSON.stringify({ repositories: { children: [], parents: [] } }),
        JSON.stringify({}),
      ]) {
        assert.equal(
          runScope({ defaultConfig: baseConfig, prConfig }),
          expected,
        );
      }
    });

    it("既定ブランチの設定が取得できない場合は自リポジトリのみ（PR 側設定は無視）", () => {
      const prConfig = JSON.stringify({
        repositories: { children: [{ slug: "my-org/evil-repo" }] },
      });
      const expected =
        "repositories=parent-repo\nself-repository=parent-repo\nhas-related=false";
      // checkout 失敗
      assert.equal(
        runScope({ defaultConfig: baseConfig, prConfig, outcome: "failure" }),
        expected,
      );
      // ファイルが存在しない
      assert.equal(runScope({ defaultConfig: null, prConfig }), expected);
    });

    it("既定ブランチの設定 JSON が不正な場合は自リポジトリのみ", () => {
      assert.equal(
        runScope({ defaultConfig: "{ not json" }),
        "repositories=parent-repo\nself-repository=parent-repo\nhas-related=false",
      );
    });

    it("EXPLICIT_REPOS が自リポジトリ以外なら設定を参照せず custom-only になる", () => {
      assert.equal(
        runScope({ defaultConfig: baseConfig, explicit: "custom-only" }),
        "repositories=custom-only\nself-repository=parent-repo\nhas-related=false",
      );
    });

    it("別オーナーの slug は除外され、大文字小文字違いの重複は除去される", () => {
      const out = runScope({
        defaultConfig: JSON.stringify({
          repositories: {
            children: [
              { slug: "my-org/child-a" },
              { slug: "MY-ORG/CHILD-A" },
              { slug: "other-org/external-repo" },
            ],
            parents: [{ slug: "my-org/Parent-Repo" }],
          },
        }),
      });
      assert.equal(
        out,
        "repositories=parent-repo,child-a\nself-repository=parent-repo\nhas-related=true",
      );
    });

    it("静的検査: token-repos は ref なし checkout の target-dir を読まず、既定ブランチ checkout が先行し persist-credentials: false", () => {
      const steps = loadSteps();
      const scopeIdx = steps.findIndex((s) => s.id === "token-repos");
      const cfgIdx = steps.findIndex((s) => s.id === "default-branch-config");
      assert.ok(scopeIdx >= 0, "token-repos step must exist");
      assert.ok(cfgIdx >= 0, "default-branch-config step must exist");
      assert.ok(cfgIdx < scopeIdx, "default checkout must precede token-repos");

      const cfgStep = steps[cfgIdx] as ActionStep;
      assert.match(String(cfgStep.uses ?? ""), /^actions\/checkout@/);
      assert.equal(String(cfgStep.with?.["persist-credentials"]), "false");
      assert.match(
        String(cfgStep.with?.ref ?? ""),
        /github\.event\.repository\.default_branch/,
      );
      assert.doesNotMatch(
        String(cfgStep.with?.path ?? ""),
        /inputs\.target-dir/,
      );

      const scopeStep = steps[scopeIdx] as ActionStep;
      const scopeText = JSON.stringify([scopeStep.env, scopeStep.run]);
      assert.doesNotMatch(scopeText, /target-dir/);
      assert.match(
        String(scopeStep.env?.DEFAULT_CONFIG_DIR ?? ""),
        new RegExp(String(cfgStep.with?.path).replace(/\./g, "\\.")),
      );

      // ref なしで target-dir に checkout するステップは設定の読み取り元ではない
      const targetCheckout = steps.find(
        (s) =>
          /^actions\/checkout@/.test(String(s.uses ?? "")) &&
          /inputs\.target-dir/.test(String(s.with?.path ?? "")),
      );
      assert.ok(targetCheckout, "target-dir checkout must exist");
      assert.equal(targetCheckout.with?.ref, undefined);
    });
  });

  it("run-stage passes STAGE_PARENT_REPOSITORY to advance-parent and dispatches workflow_dispatch with actions:write-only token on completion stages", async () => {
    const advExpanded = expandLocalCompositeSteps(
      {
        steps: [
          {
            uses: "./.toheros/.github/actions/run-stage",
            with: {
              stage: "advance-parent",
              "parent-issue-number": "100",
              "parent-repository": "my-org/parent-repo",
            },
          },
        ],
      },
      REPO_ROOT,
    );
    assert.equal(advExpanded.steps?.length, 1);
    assert.equal(advExpanded.steps?.[0]?.env?.STAGE_PARENT_ISSUE_NUMBER, "100");
    assert.equal(
      advExpanded.steps?.[0]?.env?.STAGE_PARENT_REPOSITORY,
      "my-org/parent-repo",
    );

    for (const completionStage of [
      "sync-kanban",
      "promote-release-apply",
      "auto-merge-gate3",
      "deploy-and-discover",
    ] as const) {
      const expanded = expandLocalCompositeSteps(
        {
          steps: [
            {
              uses: "./.toheros/.github/actions/run-stage",
              with: {
                stage: completionStage,
                "dispatch-app-id": "12345",
              },
            },
          ],
        },
        REPO_ROOT,
      );
      const tokenStep = (expanded.steps ?? []).find(
        (s) => s.id === "cross-dispatch-token",
      );
      assert.ok(
        tokenStep,
        `${completionStage} must include cross-dispatch-token`,
      );
      assert.equal(tokenStep.with?.["permission-actions"], "write");
      assert.equal(tokenStep.with?.["permission-contents"], undefined);
      assert.equal(tokenStep.with?.["permission-issues"], undefined);
      assert.equal(tokenStep.with?.["permission-pull-requests"], undefined);
    }

    // Execute the actual dispatch script against a local mock GitHub API server
    const actionDoc = parseWorkflowYaml(
      readFileSync(
        join(REPO_ROOT, ".github", "actions", "run-stage", "action.yml"),
        "utf8",
      ),
    ) as YamlObject;
    const rawSteps = ((actionDoc.runs as YamlObject)?.steps ?? []) as Array<{
      name?: string;
      run?: string;
    }>;
    const dispatchScript = rawSteps.find(
      (s) => s.name === "Dispatch Cross-Repo Parent Advance",
    )?.run;
    assert.ok(
      dispatchScript,
      "Dispatch Cross-Repo Parent Advance script exists",
    );

    const received: Array<{
      method: string;
      url: string;
      auth: string;
      body: string;
    }> = [];
    const server = createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on("data", (c: Buffer) => chunks.push(c));
      req.on("end", () => {
        const body = Buffer.concat(chunks).toString("utf8");
        received.push({
          method: req.method ?? "",
          url: req.url ?? "",
          auth: String(req.headers.authorization ?? ""),
          body,
        });
        if (req.method === "GET" && req.url === "/repos/my-org/parent-repo") {
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ default_branch: "develop" }));
          return;
        }
        if (
          req.method === "POST" &&
          req.url ===
            "/repos/my-org/parent-repo/actions/workflows/board-sync.yml/dispatches"
        ) {
          res.writeHead(204);
          res.end();
          return;
        }
        res.writeHead(404);
        res.end();
      });
    });

    await new Promise<void>((resolve) =>
      server.listen(0, "127.0.0.1", resolve),
    );
    const runnerDir = mkdtempSync(join(tmpdir(), "toheros-dispatch-runner-"));
    linkSourceEngine(runnerDir);
    try {
      const port = (server.address() as AddressInfo).port;
      await execFileAsync("bash", ["-c", dispatchScript], {
        env: {
          ...process.env,
          RUNNER_TEMP: runnerDir,
          GH_TOKEN: "",
          PROJECT_PAT: "",
          DISPATCH_TOKEN: "ghs_test_minimal_token",
          CROSS_REPOS: "my-org/parent-repo",
          CROSS_ISSUES: "100",
          GH_API_URL: `http://127.0.0.1:${port}`,
        },
      });
      assert.equal(received.length, 2);
      assert.equal(received[0]?.method, "GET");
      assert.equal(received[0]?.url, "/repos/my-org/parent-repo");
      assert.equal(received[0]?.auth, "Bearer ghs_test_minimal_token");
      assert.equal(received[1]?.method, "POST");
      assert.equal(
        received[1]?.url,
        "/repos/my-org/parent-repo/actions/workflows/board-sync.yml/dispatches",
      );
      assert.deepEqual(JSON.parse(received[1]?.body ?? "{}"), {
        ref: "develop",
        inputs: {
          parent_issue_number: "100",
          parent_repository: "my-org/parent-repo",
        },
      });
    } finally {
      rmSync(runnerDir, { recursive: true, force: true });
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it("board-sync.yml & issue-write-spec.yml support Cross-Repo bot triggers while blocking in-repo bot loops", () => {
    for (const base of [
      join(REPO_ROOT, ".github", "workflows"),
      join(
        REPO_ROOT,
        "templates",
        "caller-repo",
        "shared",
        ".github",
        "workflows",
      ),
    ]) {
      const ks = readFileSync(join(base, "board-sync.yml"), "utf8");
      const ksDoc = parseWorkflowYaml(ks) as YamlObject;
      const wfDispatch = (ksDoc.on as YamlObject | undefined)
        ?.workflow_dispatch as YamlObject | undefined;
      const inputs = (wfDispatch?.inputs ?? {}) as YamlObject;
      assert.ok("parent_issue_number" in inputs);
      assert.ok("parent_repository" in inputs);
      assert.match(ks, /github\.event_name == 'workflow_dispatch'/);
      assert.match(ks, /github\.event_name == 'issues'/);

      // issue-write-spec.yml does NOT block [bot] senders so parent-repo GitHub App Issue creation + AI labeling chain-triggers child issue-write-spec
      const sw = readFileSync(join(base, "issue-write-spec.yml"), "utf8");
      assert.doesNotMatch(sw, /sender\.login|sender\.type/);
      assert.match(sw, /github\.event\.label\.name == 'AI'/);
    }

    const reusableKs = parseWorkflowYaml(
      readFileSync(
        join(REPO_ROOT, ".github", "workflows", "reusable-kanban-sync.yml"),
        "utf8",
      ),
    );
    const advSteps = reusableKs.jobs?.["advance-parent"]?.steps ?? [];
    const runAdv = advSteps.find(
      (s) => s.uses === "./.toheros/.github/actions/run-stage",
    );
    assert.equal(
      runAdv?.with?.["parent-repository"],
      `${"$"}{{ needs.sync-kanban.outputs.parent-repository }}`,
    );
  });

  it("outputs cross-parent-repository / cross-parent-issue-number on Child Repo completion and parent-issue-number / parent-repository on Parent Repo workflow_dispatch", async () => {
    const dir = mkdtempSync(join(tmpdir(), "toheros-cross-e2e-"));
    try {
      // 1. Child Repo: Child Project #20 closed -> Done under Cross-Repo parent my-org/parent-repo#100
      const childEventPath = join(dir, "child-closed.json");
      writeFileSync(
        childEventPath,
        JSON.stringify({
          action: "closed",
          issue: {
            number: 20,
            node_id: "I_20",
            state: "closed",
            title: "Child Project",
            body: "",
            parent_issue_url:
              "https://api.github.com/repos/my-org/parent-repo/issues/100",
            sub_issues_summary: { total: 2 },
            labels: [{ name: "AI" }, { name: "status:taskgroup" }],
          },
          repository: { default_branch: "develop" },
        }),
        "utf8",
      );
      const childOut = join(dir, "child-out.txt");
      writeFileSync(childOut, "", "utf8");
      const childEnv: NodeJS.ProcessEnv = {
        GITHUB_REPOSITORY: "my-org/child-repo",
        GITHUB_EVENT_PATH: childEventPath,
        GITHUB_OUTPUT: childOut,
        STAGE_EVENT_NAME: "issues",
        STAGE_EVENT_ACTION: "closed",
        STAGE_ISSUE_NUMBER: "20",
      };
      const childContainer = createContainer(childEnv);
      childContainer
        .rebind<IGitHubHttpClient>(DI_TYPES.GitHubHttpClient)
        .toConstantValue({
          async rest<T>(path: string): Promise<T> {
            if (path === "/repos/my-org/child-repo/issues/20") {
              return {
                number: 20,
                node_id: "I_20",
                state: "closed",
                title: "Child Project",
                body: "",
                labels: [{ name: "AI" }, { name: "status:taskgroup" }],
              } as T;
            }
            return {} as T;
          },
          async graphql<T>(q: string): Promise<T> {
            if (q.includes("parent {")) {
              return {
                repository: {
                  issue: {
                    id: "I_20",
                    number: 20,
                    title: "Child Project",
                    body: "",
                    state: "CLOSED",
                    repository: { nameWithOwner: "my-org/child-repo" },
                    labels: {
                      nodes: [{ name: "AI" }, { name: "status:taskgroup" }],
                    },
                    parent: {
                      id: "I_100",
                      number: 100,
                      title: "Parent Project",
                      body: "",
                      state: "OPEN",
                      repository: { nameWithOwner: "my-org/parent-repo" },
                      labels: {
                        nodes: [
                          { name: "AI" },
                          { name: "status:projectgroup" },
                        ],
                      },
                      subIssues: { nodes: [] },
                    },
                    subIssues: { nodes: [] },
                  },
                },
              } as T;
            }
            return {} as T;
          },
        });
      const childRes = await runWorkflowStage("sync-kanban", {
        env: childEnv,
        container: childContainer,
      });
      assert.equal(childRes.success, true);
      const childOutputText = readFileSync(childOut, "utf8");
      assert.doesNotMatch(childOutputText, /^parent-issue-number=/m);
      assert.match(
        childOutputText,
        /^cross-parent-repository=my-org\/parent-repo$/m,
      );
      assert.match(childOutputText, /^cross-parent-issue-number=100$/m);

      // 2. Parent Repo: workflow_dispatch on kanban-sync -> outputs parent-issue-number & parent-repository without mutating Kanban
      const parentDispatchPath = join(dir, "parent-dispatch.json");
      writeFileSync(
        parentDispatchPath,
        JSON.stringify({
          inputs: {
            parent_issue_number: "100",
            parent_repository: "my-org/parent-repo",
          },
          repository: { default_branch: "develop" },
        }),
        "utf8",
      );
      const parentOut = join(dir, "parent-out.txt");
      writeFileSync(parentOut, "", "utf8");
      const parentEnv: NodeJS.ProcessEnv = {
        GITHUB_REPOSITORY: "my-org/parent-repo",
        GITHUB_EVENT_PATH: parentDispatchPath,
        GITHUB_OUTPUT: parentOut,
        STAGE_EVENT_NAME: "workflow_dispatch",
        STAGE_EVENT_ACTION: "workflow_dispatch",
        STAGE_ISSUE_NUMBER: "100",
      };
      let restCalls = 0;
      const parentContainer = createContainer(parentEnv);
      parentContainer
        .rebind<IGitHubHttpClient>(DI_TYPES.GitHubHttpClient)
        .toConstantValue({
          async rest<T>(): Promise<T> {
            restCalls += 1;
            return {} as T;
          },
          async graphql<T>(): Promise<T> {
            restCalls += 1;
            return {} as T;
          },
        });
      const parentRes = await runWorkflowStage("sync-kanban", {
        env: parentEnv,
        container: parentContainer,
      });
      assert.equal(parentRes.success, true);
      assert.equal(restCalls, 0);
      const parentOutputText = readFileSync(parentOut, "utf8");
      assert.match(parentOutputText, /^parent-issue-number=100$/m);
      assert.match(
        parentOutputText,
        /^parent-repository=my-org\/parent-repo$/m,
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("WorkflowRouter relays cross-parent-repository & cross-parent-issue-number for promote-release-apply, auto-merge-gate3, and deploy-and-discover", async () => {
    const crossTarget = {
      parentRepository: new RepositorySlug("my-org/parent-repo"),
      parentIssueNumber: new IssueNumber(100),
    };

    // 1. promote-release-apply
    {
      const captured: Record<string, string>[] = [];
      const c = buildApplyContainer({});
      c.rebind<IActionOutputPresenter>(
        DI_TYPES.ActionOutputPresenter,
      ).toConstantValue(
        createMockActionOutputPresenter({
          formatOutputs: () => "",
          writeOutputs: (e) => {
            captured.push(
              Object.fromEntries(
                Object.entries(e).map(([k, v]) => [k, String(v)]),
              ),
            );
          },
        }),
      );
      c.rebind<IWorkflowContextLoader>(
        DI_TYPES.WorkflowContextLoader,
      ).toConstantValue(
        createMockWorkflowContextLoader({
          loadPromoteReleaseApplyInput: async () =>
            ({
              context: {
                loadParentAdvanceContext: async () => null,
                loadCrossRepoParentTarget: async () => crossTarget,
              },
              prepared: { outcome: PromoteReleasePrepareOutcomeVo.ReadyDirect },
              patch: null,
            }) as never,
        }),
      );
      c.rebind<IPromoteReleaseHandler>(
        DI_TYPES.PromoteReleaseHandler,
      ).toConstantValue(
        createMockPromoteReleaseHandler({
          apply: async () => ({
            success: true,
            code: "SUCCESS" as never,
            data: {
              outcome: PromoteReleaseOutcomeVo.Merged,
              rebased: new FlagVo(false),
              explicitlyClosedIssue: new FlagVo(false),
              advancedParent: new FlagVo(false),
            },
          }),
        }),
      );
      const res = await c
        .get<IWorkflowRouter>(DI_TYPES.WorkflowRouter)
        .run("promote-release-apply");
      assert.equal(res.success, true);
      assert.deepEqual(captured, [
        {
          outcome: "merged",
          "cross-parent-repository": "my-org/parent-repo",
          "cross-parent-issue-number": "100",
        },
      ]);
    }

    // 2. auto-merge-gate3
    {
      const captured: Record<string, string>[] = [];
      const c = createContainer({});
      c.rebind<IActionOutputPresenter>(
        DI_TYPES.ActionOutputPresenter,
      ).toConstantValue(
        createMockActionOutputPresenter({
          formatOutputs: () => "",
          writeOutputs: (e) => {
            captured.push(
              Object.fromEntries(
                Object.entries(e).map(([k, v]) => [k, String(v)]),
              ),
            );
          },
        }),
      );
      c.rebind<IWorkflowContextLoader>(
        DI_TYPES.WorkflowContextLoader,
      ).toConstantValue(
        createMockWorkflowContextLoader({
          rejectUntrustedLabelTrigger: async () => null,
          loadAutoMergeGate3Context: async () =>
            ({
              loadParentAdvanceContext: async () => null,
              loadCrossRepoParentTarget: async () => crossTarget,
            }) as never,
        }),
      );
      c.rebind<IAutoMergeGate3Handler>(
        DI_TYPES.AutoMergeGate3Handler,
      ).toConstantValue(
        createMockAutoMergeGate3Handler({
          handle: async () => ({
            success: true,
            code: "SUCCESS" as never,
            data: {
              outcome: AutoMergeGate3OutcomeVo.Merged,
              reasonCode: Gate3ReasonCodeVo.Ok,
            },
          }),
        }),
      );
      const res = await c
        .get<IWorkflowRouter>(DI_TYPES.WorkflowRouter)
        .run("auto-merge-gate3");
      assert.equal(res.success, true);
      assert.deepEqual(captured, [
        {
          outcome: "merged",
          "cross-parent-repository": "my-org/parent-repo",
          "cross-parent-issue-number": "100",
        },
      ]);
    }

    // 3. deploy-and-discover
    {
      const captured: Record<string, string>[] = [];
      const c = createContainer({});
      c.rebind<IActionOutputPresenter>(
        DI_TYPES.ActionOutputPresenter,
      ).toConstantValue(
        createMockActionOutputPresenter({
          formatOutputs: () => "",
          writeOutputs: (e) => {
            captured.push(
              Object.fromEntries(
                Object.entries(e).map(([k, v]) => [k, String(v)]),
              ),
            );
          },
        }),
      );
      c.rebind<IWorkflowContextLoader>(
        DI_TYPES.WorkflowContextLoader,
      ).toConstantValue(
        createMockWorkflowContextLoader({
          loadDeployAndDiscoverContext: async () => ({}) as never,
        }),
      );
      c.rebind<IDeployAndDiscoverHandler>(
        DI_TYPES.DeployAndDiscoverHandler,
      ).toConstantValue(
        createMockDeployAndDiscoverHandler({
          handle: async () => ({
            success: true,
            code: "SUCCESS" as never,
            data: {
              releasedIssueNumbers: [new IssueNumber(10)],
              advancedParentCount: new CountVo(0),
              discoveredIssueNumber: null,
              crossRepoParentTargets: [crossTarget],
            },
          }),
        }),
      );
      const res = await c
        .get<IWorkflowRouter>(DI_TYPES.WorkflowRouter)
        .run("deploy-and-discover");
      assert.equal(res.success, true);
      assert.deepEqual(captured, [
        {
          "cross-parent-repository": "my-org/parent-repo",
          "cross-parent-issue-number": "100",
        },
      ]);
    }
  });
});
