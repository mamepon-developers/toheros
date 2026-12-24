import "reflect-metadata";
import assert from "node:assert/strict";
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, it } from "node:test";
import { isToherosOwnWorkflow } from "../core/entities/utility/index.ts";
import * as vo from "../core/entities/vo/index.ts";
import { getExpectedStarterFileText } from "../scripts/build-caller-templates.mjs";
import type { IClientBoardApi } from "../src/client/interfaces/IClientBoardApi.ts";
import type { IClientIssueApi } from "../src/client/interfaces/IClientIssueApi.ts";
import type { IClientLabelApi } from "../src/client/interfaces/IClientLabelApi.ts";
import { DI_TYPES } from "../src/DITypes.ts";
import {
  buildBaseContainer,
  createContainer,
  runWorkflowStage,
} from "../src/di.config.ts";
import type { IClaudeRepository } from "../src/repository/interfaces/IClaudeRepository.ts";
import { STAGE_HANDLER_REQUIREMENTS } from "../src/router/implement/StageHandlerRequirements.ts";
import {
  type IWorkflowRouter,
  WORKFLOW_STAGES,
} from "../src/router/interfaces/IWorkflowRouter.ts";
import { createMockClientBoardApi } from "./helpers/mocks.ts";
import {
  expandLocalCompositeSteps,
  parseWorkflowYaml,
  type YamlObject,
} from "./helpers/workflow-yaml-parser.ts";

const REPO_ROOT = resolve(import.meta.dirname, "..");
const SELF_WORKFLOWS_DIR = join(REPO_ROOT, ".github", "workflows");
const PARENT_WORKFLOWS_DIR = join(
  REPO_ROOT,
  "templates",
  "caller-repo",
  "parent",
  ".github",
  "workflows",
);
const CHILD_WORKFLOWS_DIR = join(
  REPO_ROOT,
  "templates",
  "caller-repo",
  "child",
  ".github",
  "workflows",
);

/**
 * GitHub Actions の `issues.labeled` ジョブ `if:` 式を `{ action, addedLabel, issueLabels }` に対して評価する。
 */
function evaluateLabeledJobIf(
  rawIf: string,
  event: {
    readonly action: string;
    readonly addedLabel: string;
    readonly issueLabels: readonly string[];
  },
): boolean {
  const expr = rawIf
    .replace(/\bgithub\.event\.action\b/g, "__ev.action")
    .replace(/\bgithub\.event\.label\.name\b/g, "__ev.addedLabel")
    .replace(
      /contains\(\s*github\.event\.issue\.labels\.\*\.name\s*,\s*'([^']+)'\s*\)/g,
      "__ev.issueLabels.includes('$1')",
    );
  assert.doesNotMatch(
    expr,
    /\bgithub\./,
    `Unhandled github.* expression in if: ${expr}`,
  );
  const fn = new Function("__ev", `return Boolean(${expr});`) as (
    ev: typeof event,
  ) => boolean;
  return fn(event);
}

describe("Issue #1318: 親 Repo 専用の分割ステージ・Reusable Workflow・親スターター配線", () => {
  it("reusable-parent-project-decomposer.yml が split-parent-project を決定論実行し、Issue 単位 concurrency・contents: read・Anthropic 非依存を満たす", () => {
    const src = readFileSync(
      join(SELF_WORKFLOWS_DIR, "reusable-parent-project-decomposer.yml"),
      "utf8",
    );
    assert.doesNotMatch(
      src,
      /anthropic-|ANTHROPIC_API_KEY|claude-prefix/i,
      "reusable-parent-project-decomposer.yml must not declare Anthropic inputs or secrets",
    );

    const doc = parseWorkflowYaml(src);
    const raw = doc as unknown as YamlObject;
    assert.equal(
      "concurrency" in raw,
      false,
      "workflow-level concurrency must not be declared",
    );

    const job = doc.jobs?.["split-parent-project"];
    assert.ok(job, "split-parent-project job must exist");
    assert.deepEqual(job.permissions, {
      contents: "read",
      "id-token": "write",
    });
    const gha = (inner: string) => `${"$"}{{ ${inner} }}`;
    assert.deepEqual(
      (job as unknown as { concurrency?: unknown }).concurrency,
      {
        group: `toheros-${gha("github.repository")}-issue-${gha("inputs.issue-number")}`,
        "cancel-in-progress": false,
      },
    );

    const prepStep = (job.steps ?? []).find(
      (s) => s.uses === "./.toheros/.github/actions/prepare-trusted-stage",
    );
    assert.ok(prepStep, "must invoke prepare-trusted-stage");
    assert.equal(prepStep.with?.contents, "read");

    const runStep = (job.steps ?? []).find(
      (s) => s.uses === "./.toheros/.github/actions/run-stage",
    );
    assert.ok(runStep, "must invoke run-stage");
    assert.equal(runStep.with?.stage, "split-parent-project");

    const expanded = expandLocalCompositeSteps(job, REPO_ROOT);
    const appTokenStep = (expanded.steps ?? []).find(
      (s) => s.id === "app-token",
    );
    assert.equal(appTokenStep?.with?.["permission-contents"], "read");

    const deterministicStep = (expanded.steps ?? []).find(
      (s) => s.id === "run-deterministic",
    );
    assert.ok(
      deterministicStep,
      "split-parent-project must expand to run-deterministic step",
    );
    assert.equal(
      (expanded.steps ?? []).some((s) => s.id === "run-hybrid"),
      false,
      "split-parent-project must not run through run-hybrid",
    );
    assert.doesNotMatch(
      JSON.stringify(deterministicStep.env ?? {}),
      /ANTHROPIC_|AI_LOOP_CLAUDE_CLI_PREFIX/,
    );
  });

  it("親スターターの issue-decompose-group.yml と issue-decompose-project.yml の起動条件が排他になり、付与順に依存せず status:sync を除外する", () => {
    const parentSplitSrc = readFileSync(
      join(PARENT_WORKFLOWS_DIR, "issue-decompose-group.yml"),
      "utf8",
    );
    const parentDecompSrc = readFileSync(
      join(PARENT_WORKFLOWS_DIR, "issue-decompose-project.yml"),
      "utf8",
    );
    assert.doesNotMatch(
      parentSplitSrc,
      /anthropic-|ANTHROPIC_API_KEY/i,
      "issue-decompose-group.yml must not pass Anthropic vars/secrets",
    );
    assert.doesNotMatch(
      parentSplitSrc,
      /^\s*concurrency\s*:/m,
      "caller workflow must not declare concurrency",
    );

    const parentSplitDoc = parseWorkflowYaml(parentSplitSrc);
    const parentDecompDoc = parseWorkflowYaml(parentDecompSrc);
    assert.deepEqual(parentSplitDoc.permissions, {
      "id-token": "write",
      contents: "read",
    });

    const splitJob = parentSplitDoc.jobs?.["call-parent-project-decomposer"];
    const decompJob = parentDecompDoc.jobs?.["call-project-decomposer"];
    assert.ok(splitJob?.if && decompJob?.if);
    assert.match(
      splitJob.uses ?? "",
      /^mamepon-developers\/toheros\/\.github\/workflows\/reusable-parent-project-decomposer\.yml@[0-9a-f]{40}$/,
    );

    const check = (
      addedLabel: string,
      issueLabels: readonly string[],
      action = "labeled",
    ) => ({
      newWf: evaluateLabeledJobIf(splitJob.if ?? "", {
        action,
        addedLabel,
        issueLabels,
      }),
      oldWf: evaluateLabeledJobIf(decompJob.if ?? "", {
        action,
        addedLabel,
        issueLabels,
      }),
    });

    // 1. status:projectgroup -> AI の順で付与: 新ワークフローのみ起動
    assert.deepEqual(check("AI", ["status:projectgroup", "AI"]), {
      newWf: true,
      oldWf: false,
    });
    // 2. AI -> status:projectgroup の順で付与: 新ワークフローのみ起動
    assert.deepEqual(
      check("status:projectgroup", ["AI", "status:projectgroup"]),
      {
        newWf: true,
        oldWf: false,
      },
    );
    // 3. status:sync を持つ Issue では新ワークフローは一切起動しない
    assert.deepEqual(
      check("AI", ["status:projectgroup", "status:sync", "AI"]),
      {
        newWf: false,
        oldWf: false,
      },
    );
    assert.deepEqual(
      check("status:projectgroup", [
        "AI",
        "status:sync",
        "status:projectgroup",
      ]),
      {
        newWf: false,
        oldWf: false,
      },
    );
    // 4. status:sync 付与時は既存 decomposer のみ起動
    assert.deepEqual(check("status:sync", ["status:sync"]), {
      newWf: false,
      oldWf: true,
    });
    assert.deepEqual(
      check("status:sync", ["status:projectgroup", "AI", "status:sync"]),
      {
        newWf: false,
        oldWf: true,
      },
    );
    // 5. status:taskgroup + AI（順不同）は既存 decomposer のみ起動
    assert.deepEqual(check("AI", ["status:taskgroup", "AI"]), {
      newWf: false,
      oldWf: true,
    });
    assert.deepEqual(check("status:taskgroup", ["AI", "status:taskgroup"]), {
      newWf: false,
      oldWf: true,
    });
    // 6. 片方のみのラベル付与ではどちらも起動しない
    assert.deepEqual(check("status:projectgroup", ["status:projectgroup"]), {
      newWf: false,
      oldWf: false,
    });
    assert.deepEqual(check("AI", ["AI"]), {
      newWf: false,
      oldWf: false,
    });
  });

  it("子スターターと toheros 自身の呼び出し側 issue-decompose-project.yml は変更されず、issue-decompose-group.yml を持たない", () => {
    assert.equal(
      existsSync(join(CHILD_WORKFLOWS_DIR, "issue-decompose-group.yml")),
      false,
    );
    assert.equal(
      existsSync(join(SELF_WORKFLOWS_DIR, "issue-decompose-group.yml")),
      false,
    );

    const selfDecomp = readFileSync(
      join(SELF_WORKFLOWS_DIR, "issue-decompose-project.yml"),
      "utf8",
    );
    const childDecomp = readFileSync(
      join(CHILD_WORKFLOWS_DIR, "issue-decompose-project.yml"),
      "utf8",
    );
    assert.equal(
      selfDecomp,
      getExpectedStarterFileText(
        "toheros",
        ".github/workflows/issue-decompose-project.yml",
      ),
    );
    assert.equal(
      childDecomp,
      getExpectedStarterFileText(
        "child",
        ".github/workflows/issue-decompose-project.yml",
      ),
    );
    assert.match(selfDecomp, /status:projectgroup/);
    assert.match(selfDecomp, /status:taskgroup/);
    assert.match(selfDecomp, /status:sync/);
  });

  it("split-parent-project ステージ配線と CiFailureSummary 自己ワークフロー判定が整合している", () => {
    assert.ok(
      (WORKFLOW_STAGES as readonly string[]).includes("split-parent-project"),
    );
    assert.deepEqual(STAGE_HANDLER_REQUIREMENTS["split-parent-project"], [
      DI_TYPES.DecomposeProjectHandler,
    ]);
    assert.ok(
      buildBaseContainer({}).get<IWorkflowRouter>(DI_TYPES.WorkflowRouter),
    );
    assert.equal(
      isToherosOwnWorkflow({
        name: "AI Parent Project Decomposer (ProjectGroup + AI -> Sub-issues)",
      }),
      true,
    );
    assert.equal(
      isToherosOwnWorkflow({
        path: ".github/workflows/issue-decompose-group.yml",
      }),
      true,
    );
    assert.equal(
      isToherosOwnWorkflow({
        path: ".github/workflows/parent-project-decomposer.yml",
      }),
      true,
    );
    assert.equal(
      isToherosOwnWorkflow({
        name: "call-parent-project-decomposer / Parent Project Decomposer",
      }),
      true,
    );
    assert.equal(
      isToherosOwnWorkflow({
        referencedWorkflowPaths: [
          "mamepon-developers/toheros/.github/workflows/reusable-parent-project-decomposer.yml@ec9d5c5a3308eb99767d603b1dbbc04b4c03180c",
        ],
      }),
      true,
    );
  });

  it("WorkflowRouter 経由の split-parent-project: 信頼済み操作者のみ子 Issue を作成し、未信頼操作者のラベル付与では一切作成・変更しない", async () => {
    const runSplitWithSender = async (opts: {
      readonly sender: {
        readonly login: string;
        readonly type?: string;
      } | null;
      readonly senderPermission: string | "throw";
      readonly authorPermission?: string;
    }) => {
      const dir = mkdtempSync(join(tmpdir(), "parent-split-e2e-"));
      try {
        const eventPath = join(dir, "event.json");
        const parentBody = "## 認証機能\nログイン対応\n\n## 決済機能\n請求対応";
        writeFileSync(
          eventPath,
          JSON.stringify({
            action: "labeled",
            label: { name: "AI" },
            ...(opts.sender ? { sender: opts.sender } : {}),
            issue: {
              number: 21,
              node_id: "I_PARENT_21",
              state: "open",
              title: "親 Project",
              body: parentBody,
              user: { login: "trusted-owner", type: "User" },
              author_association: "OWNER",
              labels: [{ name: "status:projectgroup" }, { name: "AI" }],
              parent_issue_url: null,
              sub_issues_summary: { total: 0 },
            },
            repository: { default_branch: "main" },
          }),
          "utf8",
        );

        const env: NodeJS.ProcessEnv = {
          GITHUB_REPOSITORY: "mamepon-developers/project",
          GITHUB_EVENT_PATH: eventPath,
          STAGE_EVENT_NAME: "issues",
          STAGE_EVENT_ACTION: "labeled",
          STAGE_ISSUE_NUMBER: "21",
          STAGE_TRIGGER_LABEL: "AI",
        };
        const c = createContainer(env);

        const created: Array<{ title: string; labels: readonly string[] }> = [];
        const linked: number[] = [];
        const bodyUpdates: string[] = [];
        const comments: string[] = [];
        const labelMutations: string[] = [];
        const boardUpdates: string[] = [];
        let liveBody = parentBody;
        let nextNum = 100;

        c.rebind<IClientIssueApi>(DI_TYPES.ClientIssueApi).toConstantValue({
          getIssue: async (_r, num) => ({
            issueNumber: num,
            nodeId: new vo.TextVo(`I_${num.getValue()}`),
            state: vo.ItemStateVo.Open,
            title: new vo.TextVo("親 Project"),
            body: new vo.BodyVo(liveBody),
            labels: [
              new vo.LabelName("status:projectgroup"),
              new vo.LabelName("AI"),
            ],
            isPullRequest: new vo.FlagVo(false),
            hasParent: new vo.FlagVo(false),
            subIssueCount: new vo.CountVo(linked.length),
            authorAssociation: vo.AuthorAssociationVo.Owner,
            user: vo.ClientActorVo.fromPlain({
              login: "trusted-owner",
              type: "User",
            }),
          }),
          getHierarchy: async () => ({
            parent: null,
            subIssues: [],
            parentSubIssues: [],
          }),
          listEvents: async () => [],
          listComments: async () => [],
          listByLabels: async () => [],
          createComment: async (_r, _n, body) => {
            comments.push(body);
          },
          updateBody: async (_r, _n, body) => {
            liveBody = body;
            bodyUpdates.push(body);
          },
          close: async () => {},
          create: async (_r, input) => {
            const n = ++nextNum;
            created.push({
              title: input.title.getValue(),
              labels: (input.labels ?? []).map((l) => l.getValue()),
            });
            return {
              id: new vo.CountVo(n),
              nodeId: new vo.TextVo(`I_${n}`),
              issueNumber: new vo.IssueNumber(n),
              htmlUrl: new vo.TextVo(`https://example.invalid/${n}`),
            };
          },
          getCollaboratorPermission: async (_r, login) => {
            if (login === "trusted-owner") {
              return vo.CollaboratorPermissionVo.from(
                opts.authorPermission ?? "admin",
              );
            }
            if (opts.senderPermission === "throw") {
              throw new Error("permission lookup failed");
            }
            return vo.CollaboratorPermissionVo.from(opts.senderPermission);
          },
          linkSubIssue: async (_r, input) => {
            linked.push(input.childIssueNumber.getValue());
          },
        });
        const labelText = (l: vo.LabelName | string): string =>
          typeof l === "string" ? l : l.getValue();
        c.rebind<IClientLabelApi>(DI_TYPES.ClientLabelApi).toConstantValue({
          ensureLabel: async () => {},
          addLabels: async (_r, n, ls) => {
            labelMutations.push(
              `add:${n.getValue()}:${ls.map(labelText).join(",")}`,
            );
          },
          setLabels: async (_r, n, ls) => {
            labelMutations.push(
              `set:${n.getValue()}:${ls.map(labelText).join(",")}`,
            );
          },
          removeLabel: async (_r, n, l) => {
            labelMutations.push(`rm:${n.getValue()}:${labelText(l)}`);
          },
          listLabels: async () => [new vo.LabelName("status:backlog")],
        });
        c.rebind<IClientBoardApi>(DI_TYPES.ClientBoardApi).toConstantValue(
          createMockClientBoardApi({
            resolveBoard: async () => null,
            findItemId: async () => null,
            addItem: async () => ({
              added: new vo.FlagVo(true),
              itemId: new vo.TextVo("PVTI_1"),
              conflictReason: null,
            }),
            updateSingleSelectField: async (u) => {
              boardUpdates.push(u.optionId.getValue());
            },
          }),
        );
        c.rebind<IClaudeRepository>(DI_TYPES.ClaudeRepository).toConstantValue({
          extractJson: <T>(s: string) => JSON.parse(s) as T,
          runAgent: async () => {
            throw new Error("Claude must not be invoked");
          },
          runJson: async () => {
            throw new Error("Claude must not be invoked");
          },
        });

        const res = await runWorkflowStage("split-parent-project", {
          env,
          container: c,
        });
        return {
          res,
          created,
          linked,
          bodyUpdates,
          comments,
          labelMutations,
          boardUpdates,
        };
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    };

    // 未信頼操作者（triage / read / none / API エラー / sender 欠落）は親 Issue 作成者が admin でも一切書き込まない
    for (const badCase of [
      {
        sender: { login: "triage-user", type: "User" },
        senderPermission: "triage",
      },
      {
        sender: { login: "reader", type: "User" },
        senderPermission: "read",
      },
      {
        sender: { login: "outsider", type: "User" },
        senderPermission: "none",
      },
      {
        sender: { login: "flaky-user", type: "User" },
        senderPermission: "throw" as const,
      },
      {
        sender: null,
        senderPermission: "write",
      },
    ]) {
      const out = await runSplitWithSender(badCase);
      assert.equal(out.res.success, true);
      assert.equal(
        (
          out.res.data as { outcome?: { getValue(): string } } | undefined
        )?.outcome?.getValue(),
        "skipped",
      );
      assert.deepEqual(out.created, []);
      assert.deepEqual(out.linked, []);
      assert.deepEqual(out.bodyUpdates, []);
      assert.deepEqual(out.comments, []);
      assert.deepEqual(out.labelMutations, []);
    }

    // 信頼済みコラボレータ（write）によるラベル付与では Backlog の子 Issue 2 件を作成・リンクする
    const trusted = await runSplitWithSender({
      sender: { login: "maintainer-user", type: "User" },
      senderPermission: "write",
    });
    assert.equal(trusted.res.success, true);
    assert.equal(
      (
        trusted.res.data as { outcome?: { getValue(): string } } | undefined
      )?.outcome?.getValue(),
      "decomposed",
    );
    assert.deepEqual(trusted.created, [
      { title: "認証機能", labels: ["status:backlog"] },
      { title: "決済機能", labels: ["status:backlog"] },
    ]);
    assert.deepEqual(trusted.linked, [101, 102]);
    assert.equal(trusted.comments.length, 1);
  });
});
