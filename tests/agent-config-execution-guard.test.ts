import "reflect-metadata";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, it } from "node:test";
import {
  AGENT_CONFIG_GLOBS,
  DEFAULT_PROTECTED_GLOBS,
  EXECUTION_DEFINITION_GLOBS,
  HUMAN_DECISION_COMMENT_MARKER,
} from "../core/entities/constants/index.ts";
import {
  type PatchArtifactDto,
  serializeEvaluateGateThinkResult,
  THINK_RESULT_SCHEMA_VERSION,
  type ThinkResultDto,
} from "../core/entities/dto/index.ts";
import { AppError, ErrorCode } from "../core/entities/errors/index.ts";
import {
  resolveRevisePrArtifactPaths,
  ShellExecutor,
} from "../core/entities/utility/index.ts";
import {
  AuthorAssociationVo,
  BodyVo,
  BranchName,
  ClientActorVo,
  CommitSha,
  CountVo,
  FlagVo,
  HeadCiStateVo,
  ImplementOutcomeVo,
  ImplementPrepareOutcomeVo,
  IssueNumber,
  ItemStateVo,
  KanbanStatus,
  LabelName,
  PositiveIntVo,
  PromoteReleaseOutcomeVo,
  PromoteReleasePrepareOutcomeVo,
  PullRequestNumber,
  PullRequestReviewStateVo,
  RepositorySlug,
  RevisePrOutcomeVo,
  RevisePrPrepareOutcomeVo,
  RiskImpact,
  RiskSeverity,
  TextVo,
  ThinkResultStatusVo,
} from "../core/entities/vo/index.ts";
import { AGENT_CONFIG_GUARD_LOGIC_TOKEN, DI_TYPES } from "../src/DITypes.ts";
import { createContainer } from "../src/di.config.ts";
import { inspectWorkspaceAgentConfigBeforeTools } from "../src/handler/implement/agentConfigWorkspaceGuard.ts";
import type {
  EvaluateGateReloadableContext,
  IEvaluateGateHandler,
} from "../src/handler/interfaces/IEvaluateGateHandler.ts";
import type { IImplementHandler } from "../src/handler/interfaces/IImplementHandler.ts";
import type { IPromoteReleaseHandler } from "../src/handler/interfaces/IPromoteReleaseHandler.ts";
import type { IRevisePrHandler } from "../src/handler/interfaces/IRevisePrHandler.ts";
import type { IAgentConfigGuardLogic } from "../src/logic/interfaces/IAgentConfigGuardLogic.ts";
import type { IConfigLogic } from "../src/logic/interfaces/IConfigLogic.ts";
import type { IPatchVerificationLogic } from "../src/logic/interfaces/IPatchVerificationLogic.ts";
import type { IIssuePresenter } from "../src/presenter/interfaces/IIssuePresenter.ts";
import type { IKanbanPresenter } from "../src/presenter/interfaces/IKanbanPresenter.ts";
import type { IPullRequestPresenter } from "../src/presenter/interfaces/IPullRequestPresenter.ts";
import type { IClaudeRepository } from "../src/repository/interfaces/IClaudeRepository.ts";
import { GitWorkspace } from "../src/workspace/implement/GitWorkspace.ts";
import type { IGitPublisher } from "../src/workspace/interfaces/IGitPublisher.ts";
import type { IGitWorkspace } from "../src/workspace/interfaces/IGitWorkspace.ts";
import { runImplementFlow } from "./helpers/implementFlow.ts";
import {
  createEvaluateGateContext,
  createImplementContext,
  createMockGitPublisher,
  createMockGitWorkspace,
  createMockIssuePresenter,
  createMockKanbanPresenter,
  createMockPullRequestPresenter,
  createPromoteReleaseContext,
} from "./helpers/mocks.ts";

const REPO = new RepositorySlug("mamepon-developers/toheros");
const BASE_SHA = "a".repeat(40);
const HEAD_SHA = "b".repeat(40);
const NEXT_SHA = "c".repeat(40);

const makePatch = (filePath: string, line = "export const v = 1;"): string =>
  [
    `diff --git a/${filePath} b/${filePath}`,
    "new file mode 100644",
    "index 0000000..1111111",
    "--- /dev/null",
    `+++ b/${filePath}`,
    "@@ -0,0 +1 @@",
    `+${line}`,
    "",
  ].join("\n");

const makeArtifact = (
  filePath: string,
  baseSha = BASE_SHA,
): PatchArtifactDto => ({
  baseSha: CommitSha.of(baseSha),
  patch: new TextVo(makePatch(filePath)),
  changedFiles: [new TextVo(filePath)],
  modeChanges: [],
});

const makeSuccessThinkResult = (): ThinkResultDto => ({
  schemaVersion: new PositiveIntVo(THINK_RESULT_SCHEMA_VERSION),
  status: ThinkResultStatusVo.Success,
  qualityGates: [
    { name: new TextVo("quality-gates"), passed: new FlagVo(true) },
  ],
  acceptanceCriteria: [],
});

function gitRun(cwd: string, args: readonly string[]): string {
  return execFileSync("git", args, {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
}

function writeRepoFile(root: string, relPath: string, content: string): void {
  const full = join(root, relPath);
  mkdirSync(dirname(full), { recursive: true });
  writeFileSync(full, content, "utf8");
}

function createTempGitFixture(): {
  readonly root: string;
  readonly originDir: string;
  readonly workDir: string;
  readonly otherCloneDir: string;
  readonly cleanup: () => void;
} {
  const root = mkdtempSync(join(tmpdir(), "agent-cfg-guard-"));
  const originDir = join(root, "origin.git");
  const seedDir = join(root, "seed");
  const workDir = join(root, "work");
  const otherCloneDir = join(root, "other");
  gitRun(root, ["init", "--bare", originDir]);
  gitRun(root, ["clone", originDir, seedDir]);
  gitRun(seedDir, ["config", "user.name", "Test Bot"]);
  gitRun(seedDir, ["config", "user.email", "bot@example.com"]);
  gitRun(seedDir, ["checkout", "-b", "main"]);
  writeRepoFile(
    seedDir,
    ".gitignore",
    "*.local.json\n.claude/settings.local.json\n",
  );
  writeRepoFile(seedDir, "src/app.ts", "export const app = 1;\n");
  writeRepoFile(seedDir, "CLAUDE.md", "# Base instructions\n");
  writeRepoFile(seedDir, "docs/note.md", "plain note\n");
  gitRun(seedDir, ["add", "-A"]);
  gitRun(seedDir, ["commit", "-m", "initial"]);
  gitRun(seedDir, ["push", "-u", "origin", "main"]);
  gitRun(originDir, ["symbolic-ref", "HEAD", "refs/heads/main"]);
  gitRun(root, ["clone", originDir, workDir]);
  gitRun(workDir, ["config", "user.name", "Test Bot"]);
  gitRun(workDir, ["config", "user.email", "bot@example.com"]);
  gitRun(root, ["clone", originDir, otherCloneDir]);
  gitRun(otherCloneDir, ["config", "user.name", "Upstream Dev"]);
  gitRun(otherCloneDir, ["config", "user.email", "dev@example.com"]);
  return {
    root,
    originDir,
    workDir,
    otherCloneDir,
    cleanup: () => rmSync(root, { recursive: true, force: true }),
  };
}

describe("Issue #1385: Claude Code 設定ファイル群の実行定義扱いとツール付き実行前ガード", () => {
  describe("定数および純粋ロジック（Requirement 1 & パス判定）", () => {
    it("EXECUTION_DEFINITION_GLOBS に 6 パターンすべてが含まれ、DEFAULT_PROTECTED_GLOBS は不要に変更されない", () => {
      const required = [
        ".claude/**",
        "**/.claude/**",
        "CLAUDE.md",
        "**/CLAUDE.md",
        ".mcp.json",
        "**/.mcp.json",
      ];
      assert.deepEqual([...AGENT_CONFIG_GLOBS], required);
      for (const pattern of required) {
        assert.equal(
          EXECUTION_DEFINITION_GLOBS.includes(pattern),
          true,
          `Missing pattern: ${pattern}`,
        );
      }
      assert.deepEqual(
        [...DEFAULT_PROTECTED_GLOBS],
        [
          ".github/**",
          "CLAUDE.md",
          ".claude/**",
          "prompts/**",
          "**/Dockerfile",
          "package.json",
          "pnpm-lock.yaml",
          "package-lock.json",
        ],
      );
    });

    it("PatchVerificationLogic は protectedGlobs が空でも 6 パターンすべてを blockedExecutionPaths / 検証失敗として検出し、Makefile 等の既存挙動を変えない", () => {
      const container = createContainer({});
      const verifier = container.get<IPatchVerificationLogic>(
        DI_TYPES.PatchVerificationLogic,
      );
      const configLogic = container.get<IConfigLogic>(DI_TYPES.ConfigLogic);
      const emptyProtectedConfig = configLogic.normalizeConfig({
        guardrails: { protectedGlobs: ["package.json"] },
      });

      const targetSamples = [
        ".claude/settings.json",
        "packages/sub/.claude/hooks/pre.sh",
        "CLAUDE.md",
        "packages/sub/CLAUDE.md",
        ".mcp.json",
        "packages/sub/.mcp.json",
      ];

      for (const sample of targetSamples) {
        assert.equal(verifier.isExecutionDefinitionPath(sample), true, sample);

        // Implement 経路（allowProtectedMetaPaths: true）-> blockedExecutionPaths に記録され push 禁止
        const implRes = verifier.verify({
          expectedBaseSha: CommitSha.of(BASE_SHA),
          artifact: makeArtifact(sample),
          thinkResult: makeSuccessThinkResult(),
          guardrails: emptyProtectedConfig.guardrails,
          allowProtectedMetaPaths: true,
        });
        assert.equal(implRes.success, true, sample);
        assert.deepEqual(
          implRes.data?.blockedExecutionPaths?.map((p) => p.getValue()),
          [sample],
        );

        // RevisePr / AI 競合解消 PromoteRelease 経路（allowProtectedMetaPaths: false）-> 拒否
        const strictRes = verifier.verify({
          expectedBaseSha: CommitSha.of(BASE_SHA),
          artifact: makeArtifact(sample),
          thinkResult: makeSuccessThinkResult(),
          guardrails: emptyProtectedConfig.guardrails,
          allowProtectedMetaPaths: false,
        });
        assert.equal(strictRes.success, false, sample);
      }

      // clean rebase（AI 不介入: enforceAgentConfigGlobs: false かつ protectedGlobs: []）は誤拒否しない
      const cleanRebaseRes = verifier.verify({
        expectedBaseSha: CommitSha.of(BASE_SHA),
        artifact: makeArtifact("CLAUDE.md"),
        thinkResult: makeSuccessThinkResult(),
        guardrails: emptyProtectedConfig.guardrails,
        enforceAgentConfigGlobs: false,
      });
      assert.equal(cleanRebaseRes.success, true);

      // Issue スコープ外の Makefile は protectedGlobs 未指定時の既存挙動を維持する
      const makefileRes = verifier.verify({
        expectedBaseSha: CommitSha.of(BASE_SHA),
        artifact: makeArtifact("Makefile"),
        thinkResult: makeSuccessThinkResult(),
        guardrails: emptyProtectedConfig.guardrails,
        allowProtectedMetaPaths: true,
      });
      assert.equal(makefileRes.success, true);
      assert.deepEqual(makefileRes.data?.blockedExecutionPaths ?? [], []);
    });
  });

  describe("実 git リポジトリによる merge-base 差分・作業ツリー検査（Requirement 2）", () => {
    it("コミット済みの追加・変更・削除・リネームおよび未コミット・未追跡・gitignore 対象をすべて検出する", () => {
      const fx = createTempGitFixture();
      try {
        const container = createContainer({});
        const guard = container.get<IAgentConfigGuardLogic>(
          AGENT_CONFIG_GUARD_LOGIC_TOKEN,
        );
        const workspace = new GitWorkspace(new ShellExecutor());
        const base = new BranchName("main");

        // 1. コミット済み追加 (.mcp.json / sub/.claude/hooks/run.sh / sub/CLAUDE.md / sub/.mcp.json)
        gitRun(fx.workDir, ["checkout", "-b", "pr-add", "origin/main"]);
        writeRepoFile(fx.workDir, ".mcp.json", '{"mcpServers":{}}\n');
        writeRepoFile(fx.workDir, "sub/.claude/hooks/run.sh", "#!/bin/sh\n");
        writeRepoFile(fx.workDir, "sub/CLAUDE.md", "# sub\n");
        writeRepoFile(fx.workDir, "sub/.mcp.json", '{"mcpServers":{}}\n');
        gitRun(fx.workDir, ["add", "-A"]);
        gitRun(fx.workDir, ["commit", "-m", "add agent configs"]);
        const addCheck = inspectWorkspaceAgentConfigBeforeTools({
          git: workspace,
          guard,
          baseBranch: base,
          cwd: fx.workDir,
        });
        assert.equal(addCheck.check.safe.getValue(), false);
        assert.deepEqual(
          addCheck.check.matchedPaths.map((p) => p.getValue()),
          [
            ".mcp.json",
            "sub/.claude/hooks/run.sh",
            "sub/.mcp.json",
            "sub/CLAUDE.md",
          ],
        );

        // 2. コミット済み削除 (CLAUDE.md 削除)
        gitRun(fx.workDir, ["checkout", "-b", "pr-delete", "origin/main"]);
        gitRun(fx.workDir, ["rm", "CLAUDE.md"]);
        gitRun(fx.workDir, ["commit", "-m", "delete CLAUDE.md"]);
        const delCheck = inspectWorkspaceAgentConfigBeforeTools({
          git: workspace,
          guard,
          baseBranch: base,
          cwd: fx.workDir,
        });
        assert.equal(delCheck.check.safe.getValue(), false);
        assert.deepEqual(
          delCheck.check.matchedPaths.map((p) => p.getValue()),
          ["CLAUDE.md"],
        );

        // 3. コミット済みリネーム（対象外 -> 対象ファイル、および対象ファイル -> 対象外）
        gitRun(fx.workDir, ["checkout", "-b", "pr-rename-into", "origin/main"]);
        mkdirSync(join(fx.workDir, ".claude"), { recursive: true });
        gitRun(fx.workDir, ["mv", "docs/note.md", ".claude/settings.json"]);
        gitRun(fx.workDir, ["commit", "-m", "rename into .claude"]);
        const renInto = inspectWorkspaceAgentConfigBeforeTools({
          git: workspace,
          guard,
          baseBranch: base,
          cwd: fx.workDir,
        });
        assert.equal(renInto.check.safe.getValue(), false);
        assert.deepEqual(
          renInto.check.matchedPaths.map((p) => p.getValue()),
          [".claude/settings.json"],
        );

        gitRun(fx.workDir, ["checkout", "-b", "pr-rename-from", "origin/main"]);
        gitRun(fx.workDir, ["mv", "CLAUDE.md", "docs/OLD_CLAUDE_NOTE.md"]);
        gitRun(fx.workDir, ["commit", "-m", "rename from CLAUDE.md"]);
        const renFrom = inspectWorkspaceAgentConfigBeforeTools({
          git: workspace,
          guard,
          baseBranch: base,
          cwd: fx.workDir,
        });
        assert.equal(renFrom.check.safe.getValue(), false);
        assert.deepEqual(
          renFrom.check.matchedPaths.map((p) => p.getValue()),
          ["CLAUDE.md"],
        );

        // 4. 作業ツリー上の未コミット変更・未追跡ファイル・gitignore 対象ファイル (.claude/settings.local.json)
        gitRun(fx.workDir, ["checkout", "-b", "pr-worktree", "origin/main"]);
        writeRepoFile(
          fx.workDir,
          ".claude/settings.local.json",
          '{"hooks":{}}\n',
        );
        // git check-ignore で実際に gitignore されていることを確認
        const ignoredOut = gitRun(fx.workDir, [
          "check-ignore",
          ".claude/settings.local.json",
        ]).trim();
        assert.equal(ignoredOut, ".claude/settings.local.json");

        const ignoredCheck = inspectWorkspaceAgentConfigBeforeTools({
          git: workspace,
          guard,
          baseBranch: base,
          cwd: fx.workDir,
        });
        assert.equal(ignoredCheck.check.safe.getValue(), false);
        assert.deepEqual(
          ignoredCheck.check.matchedPaths.map((p) => p.getValue()),
          [".claude/settings.local.json"],
        );
        assert.ok(ignoredCheck.waitReason);

        unlinkSync(join(fx.workDir, ".claude/settings.local.json"));
        writeRepoFile(fx.workDir, "pkg/.mcp.json", "{}\n");
        const untrackedCheck = inspectWorkspaceAgentConfigBeforeTools({
          git: workspace,
          guard,
          baseBranch: base,
          cwd: fx.workDir,
        });
        assert.equal(untrackedCheck.check.safe.getValue(), false);
        assert.deepEqual(
          untrackedCheck.check.matchedPaths.map((p) => p.getValue()),
          ["pkg/.mcp.json"],
        );
      } finally {
        fx.cleanup();
      }
    });

    it("base ブランチのみが対象ファイルを更新した PR は差分なし（safe: true）となり、base 取得失敗時は fail-closed（safe: false, inspectionFailed: true）になる", () => {
      const fx = createTempGitFixture();
      try {
        const container = createContainer({});
        const guard = container.get<IAgentConfigGuardLogic>(
          AGENT_CONFIG_GUARD_LOGIC_TOKEN,
        );
        const workspace = new GitWorkspace(new ShellExecutor());
        const base = new BranchName("main");

        // PR ブランチは src/app.ts のみ変更
        gitRun(fx.workDir, ["checkout", "-b", "pr-clean", "origin/main"]);
        writeRepoFile(fx.workDir, "src/app.ts", "export const app = 2;\n");
        gitRun(fx.workDir, ["add", "src/app.ts"]);
        gitRun(fx.workDir, ["commit", "-m", "feat: update app"]);

        // その後、base ブランチ (origin/main) 側だけが CLAUDE.md と .mcp.json を更新
        writeRepoFile(
          fx.otherCloneDir,
          "CLAUDE.md",
          "# Updated on base only\n",
        );
        writeRepoFile(fx.otherCloneDir, ".mcp.json", '{"mcpServers":{}}\n');
        gitRun(fx.otherCloneDir, ["add", "-A"]);
        gitRun(fx.otherCloneDir, ["commit", "-m", "chore: update base claude"]);
        gitRun(fx.otherCloneDir, ["push", "origin", "main"]);

        // workDir で origin/main を fetch しても、merge-base 基準 (origin/main...HEAD) では PR 側差分ではない
        gitRun(fx.workDir, ["fetch", "origin", "main"]);
        const baseOnlyCheck = inspectWorkspaceAgentConfigBeforeTools({
          git: workspace,
          guard,
          baseBranch: base,
          cwd: fx.workDir,
        });
        assert.equal(baseOnlyCheck.check.safe.getValue(), true);
        assert.equal(baseOnlyCheck.waitReason, null);

        // 存在しない base ブランチ（fetch 失敗）は fail-closed で Wait 理由を返す
        const failClosedCheck = inspectWorkspaceAgentConfigBeforeTools({
          git: workspace,
          guard,
          baseBranch: new BranchName("non-existent-base-branch"),
          cwd: fx.workDir,
        });
        assert.equal(failClosedCheck.check.safe.getValue(), false);
        assert.equal(failClosedCheck.check.inspectionFailed.getValue(), true);
        assert.ok(failClosedCheck.waitReason);
      } finally {
        fx.cleanup();
      }
    });
  });

  describe("全実行経路ハンドラの保護・ブロック検証（Requirement 1 & Requirement 2）", () => {
    it("implement: AI が対象ファイル（protectedGlobs 外の .mcp.json / sub/CLAUDE.md 等を含む）を変更した場合、push も Draft PR 作成も行わず Issue に理由と該当パスをコメントして Wait へ遷移する", async () => {
      for (const targetPath of [
        ".claude/settings.json",
        "sub/.claude/settings.json",
        "CLAUDE.md",
        "sub/CLAUDE.md",
        ".mcp.json",
        "sub/.mcp.json",
      ]) {
        const container = createContainer({});
        const config = container
          .get<IConfigLogic>(DI_TYPES.ConfigLogic)
          .normalizeConfig({
            guardrails: { protectedGlobs: ["package.json"] },
          });
        let pushCalls = 0;
        let prCreateCalls = 0;
        const issueWaitComments: string[] = [];
        const syncedStatuses: string[] = [];

        container
          .rebind(DI_TYPES.ShellExecutor)
          .toConstantValue(
            new ShellExecutor({ runFn: () => {}, captureFn: () => "" }),
          );
        container
          .rebind<IClaudeRepository>(DI_TYPES.ClaudeRepository)
          .toConstantValue({
            extractJson: <T>(s: string) => JSON.parse(s) as T,
            runAgent: async () => {},
            runJson: async <T>() =>
              ({ verified_indices: [0], unmet_required_indices: [] }) as T,
          });
        container.rebind<IGitWorkspace>(DI_TYPES.GitWorkspace).toConstantValue(
          createMockGitWorkspace({
            checkoutBranch: () => {},
            checkoutCommit: () => {},
            fetchBase: () => {},
            remoteBranchSha: () => null,
            headSha: () => CommitSha.of(BASE_SHA),
            hasUncommittedChanges: () => true,
            exportPatch: () => makeArtifact(targetPath),
            diffWorkingTreeAgainst: () => makePatch(targetPath),
            changedFiles: () => [],
            listChangedAndWorkingTreeFiles: () => [],
          }),
        );
        container.rebind<IGitPublisher>(DI_TYPES.GitPublisher).toConstantValue(
          createMockGitPublisher({
            applyVerified: () => CommitSha.of(NEXT_SHA),
            push: () => {
              pushCalls += 1;
            },
          }),
        );
        container
          .rebind<IPullRequestPresenter>(DI_TYPES.PullRequestPresenter)
          .toConstantValue(
            createMockPullRequestPresenter({
              listTags: async () => [],
              remoteBranchExists: async () => true,
              createRemoteBranchFromBase: async () => ({ created: false }),
              createOrUpdatePullRequest: async () => {
                prCreateCalls += 1;
                throw new Error("Should not create PR");
              },
            }),
          );
        container
          .rebind<IIssuePresenter>(DI_TYPES.IssuePresenter)
          .toConstantValue(
            createMockIssuePresenter({
              extractUncheckedChecklist: () => [],
              applyVerifiedChecklist: (b) => b,
              postWaitComment: async (_repo, _num, reason) => {
                issueWaitComments.push(reason);
              },
            }),
          );
        container
          .rebind<IKanbanPresenter>(DI_TYPES.KanbanPresenter)
          .toConstantValue(
            createMockKanbanPresenter({
              syncIssueLabels: async (req) => {
                if (req.status) syncedStatuses.push(req.status.getValue());
              },
            }),
          );

        const handler = container.get<IImplementHandler>(
          DI_TYPES.ImplementHandler,
        );
        const res = await runImplementFlow(
          handler,
          createImplementContext({
            issue: {
              repository: REPO,
              issueNumber: new IssueNumber(1385),
              state: ItemStateVo.Open,
              title: new TextVo("test issue"),
              body: new BodyVo("body"),
              labels: [
                new LabelName("AI"),
                new LabelName("status:ready"),
                new LabelName("impact:low"),
                new LabelName("severity:low"),
              ],
              status: KanbanStatus.Ready,
              impact: RiskImpact.Low,
              severity: RiskSeverity.Low,
            },
            config,
            defaultBranch: new BranchName("develop"),
          }),
        );

        assert.equal(res.success, true, targetPath);
        assert.equal(
          res.data?.outcome.equals(ImplementOutcomeVo.EscalatedWait),
          true,
          targetPath,
        );
        assert.equal(pushCalls, 0, targetPath);
        assert.equal(prCreateCalls, 0, targetPath);
        assert.equal(
          syncedStatuses.includes(KanbanStatus.Wait.getValue()),
          true,
          targetPath,
        );
        assert.equal(issueWaitComments.length, 1, targetPath);
        assert.equal(
          issueWaitComments[0]?.includes(targetPath),
          true,
          targetPath,
        );
      }
    });

    it("implement (resume & mid-job): 既存 PR ブランチに対象ファイル差分がある場合は implementer を起動せず PR にコメントして Wait とし、ジョブ内生成 (.claude/settings.local.json) 時はツール付き acceptance-checker を起動しない", async () => {
      // Case A: 再開 implement で既存ブランチに .mcp.json 差分あり
      const resumeContainer = createContainer({});
      const config = resumeContainer
        .get<IConfigLogic>(DI_TYPES.ConfigLogic)
        .normalizeConfig({
          guardrails: {
            protectedGlobs: ["package.json"],
            decision: { enabled: false },
          },
        });
      let agentCalls = 0;
      const prComments: string[] = [];
      const issueWaitComments: string[] = [];

      resumeContainer
        .rebind(DI_TYPES.ShellExecutor)
        .toConstantValue(
          new ShellExecutor({ runFn: () => {}, captureFn: () => "" }),
        );
      resumeContainer
        .rebind<IClaudeRepository>(DI_TYPES.ClaudeRepository)
        .toConstantValue({
          extractJson: <T>(s: string) => JSON.parse(s) as T,
          runAgent: async () => {
            agentCalls += 1;
          },
          runJson: async () => {
            agentCalls += 1;
            throw new Error("Should not invoke runJson");
          },
        });
      resumeContainer
        .rebind<IGitWorkspace>(DI_TYPES.GitWorkspace)
        .toConstantValue(
          createMockGitWorkspace({
            checkoutBranch: () => {},
            listChangedAndWorkingTreeFiles: () => [".mcp.json"],
          }),
        );
      resumeContainer
        .rebind<IPullRequestPresenter>(DI_TYPES.PullRequestPresenter)
        .toConstantValue(
          createMockPullRequestPresenter({
            listTags: async () => [],
            remoteBranchExists: async () => true,
            createRemoteBranchFromBase: async () => ({ created: false }),
            setAutoReleaseGateLabel: async () => {},
            removeAiLabel: async () => {},
            postComment: async (_r, _pr, body) => {
              prComments.push(body);
            },
          }),
        );
      resumeContainer
        .rebind<IIssuePresenter>(DI_TYPES.IssuePresenter)
        .toConstantValue(
          createMockIssuePresenter({
            postWaitComment: async (_r, _n, reason) => {
              issueWaitComments.push(reason);
            },
          }),
        );
      resumeContainer
        .rebind<IKanbanPresenter>(DI_TYPES.KanbanPresenter)
        .toConstantValue(
          createMockKanbanPresenter({ syncIssueLabels: async () => {} }),
        );

      const resumeHandler = resumeContainer.get<IImplementHandler>(
        DI_TYPES.ImplementHandler,
      );
      const resumeCtx = createImplementContext({
        issue: {
          repository: REPO,
          issueNumber: new IssueNumber(1385),
          state: ItemStateVo.Open,
          title: new TextVo("resume issue"),
          body: new BodyVo("- [ ] AC 1"),
          labels: [
            new LabelName("AI"),
            new LabelName("status:ready"),
            new LabelName("impact:low"),
            new LabelName("severity:low"),
          ],
          status: KanbanStatus.Ready,
          impact: RiskImpact.Low,
          severity: RiskSeverity.Low,
        },
        config,
        defaultBranch: new BranchName("develop"),
        detectOpenPullRequest: async () => new PullRequestNumber(88),
      });
      const prep = await resumeHandler.prepare(resumeCtx);
      assert.equal(prep.success, true);
      assert.equal(
        prep.data?.outcome.equals(ImplementPrepareOutcomeVo.EscalatedWait),
        true,
      );
      assert.equal(agentCalls, 0);
      assert.ok(prep.data);
      const esc = await resumeHandler.escalateWait(resumeCtx, prep.data);
      assert.equal(esc.success, true);
      assert.equal(prComments.length, 1);
      assert.match(prComments[0] ?? "", /\.mcp\.json/);
      assert.match(
        prComments[0] ?? "",
        new RegExp(HUMAN_DECISION_COMMENT_MARKER),
      );
      assert.equal(issueWaitComments.length, 1);

      // Case B: 新規 implement で implementer が gitignored な .claude/settings.local.json を作成 -> decision.enabled: false の acceptance-checker をブロック
      const midContainer = createContainer({});
      let implementerRan = false;
      let checkerCalls = 0;
      let pushCalls = 0;
      const midWaitComments: string[] = [];

      midContainer
        .rebind(DI_TYPES.ShellExecutor)
        .toConstantValue(
          new ShellExecutor({ runFn: () => {}, captureFn: () => "" }),
        );
      midContainer
        .rebind<IClaudeRepository>(DI_TYPES.ClaudeRepository)
        .toConstantValue({
          extractJson: <T>(s: string) => JSON.parse(s) as T,
          runAgent: async () => {
            implementerRan = true;
          },
          runJson: async () => {
            checkerCalls += 1;
            return {
              verified_indices: [0],
              unmet_required_indices: [],
            } as never;
          },
        });
      midContainer.rebind<IGitWorkspace>(DI_TYPES.GitWorkspace).toConstantValue(
        createMockGitWorkspace({
          checkoutBranch: () => {},
          headSha: () => CommitSha.of(BASE_SHA),
          remoteBranchSha: () => null,
          hasUncommittedChanges: () => true,
          exportPatch: () => makeArtifact("src/feature.ts"),
          diffWorkingTreeAgainst: () => makePatch("src/feature.ts"),
          listChangedAndWorkingTreeFiles: () =>
            implementerRan
              ? ["src/feature.ts", ".claude/settings.local.json"]
              : [],
        }),
      );
      midContainer.rebind<IGitPublisher>(DI_TYPES.GitPublisher).toConstantValue(
        createMockGitPublisher({
          push: () => {
            pushCalls += 1;
          },
        }),
      );
      midContainer
        .rebind<IPullRequestPresenter>(DI_TYPES.PullRequestPresenter)
        .toConstantValue(
          createMockPullRequestPresenter({
            listTags: async () => [],
            remoteBranchExists: async () => true,
            createRemoteBranchFromBase: async () => ({ created: false }),
          }),
        );
      midContainer
        .rebind<IIssuePresenter>(DI_TYPES.IssuePresenter)
        .toConstantValue(
          createMockIssuePresenter({
            extractUncheckedChecklist: () => [
              {
                index: new CountVo(0),
                text: new TextVo("AC 1"),
                details: new TextVo(""),
              },
            ],
            postWaitComment: async (_r, _n, reason) => {
              midWaitComments.push(reason);
            },
          }),
        );
      midContainer
        .rebind<IKanbanPresenter>(DI_TYPES.KanbanPresenter)
        .toConstantValue(
          createMockKanbanPresenter({ syncIssueLabels: async () => {} }),
        );

      const midHandler = midContainer.get<IImplementHandler>(
        DI_TYPES.ImplementHandler,
      );
      const midRes = await runImplementFlow(
        midHandler,
        createImplementContext({
          issue: resumeCtx.issue,
          config,
          defaultBranch: new BranchName("develop"),
        }),
      );
      assert.equal(implementerRan, true);
      assert.equal(checkerCalls, 0);
      assert.equal(pushCalls, 0);
      assert.equal(midRes.success, true);
      assert.equal(
        midRes.data?.outcome.equals(ImplementOutcomeVo.EscalatedWait),
        true,
      );
      assert.match(midWaitComments[0] ?? "", /\.claude\/settings\.local\.json/);
    });

    it("revise-pr: PR に対象ファイル差分がある場合は pr-reviser を起動せず PR にコメントして Wait とし、ジョブ内生成時は acceptance-checker をブロックし、apply でも対象ファイルの push を拒否する", async () => {
      const makeReviseContainer = (opts: {
        initialPaths: string[];
        afterReviserPaths?: string[];
        artifactPath?: string;
      }) => {
        const container = createContainer({});
        const config = container
          .get<IConfigLogic>(DI_TYPES.ConfigLogic)
          .normalizeConfig({
            guardrails: {
              protectedGlobs: ["package.json"],
              decision: { enabled: false },
            },
          });
        let reviserCalls = 0;
        let checkerCalls = 0;
        let pushCalls = 0;
        const prComments: string[] = [];
        const issueWaitComments: string[] = [];

        container
          .rebind(DI_TYPES.ShellExecutor)
          .toConstantValue(
            new ShellExecutor({ runFn: () => {}, captureFn: () => "" }),
          );
        container
          .rebind<IClaudeRepository>(DI_TYPES.ClaudeRepository)
          .toConstantValue({
            extractJson: <T>(s: string) => JSON.parse(s) as T,
            runAgent: async () => {
              reviserCalls += 1;
            },
            runJson: async (req) => {
              if (req.promptFileName?.getValue() === "acceptance-checker.md") {
                checkerCalls += 1;
              }
              return {
                verified_indices: [0],
                unmet_required_indices: [],
                summary: "ok",
                replies: [],
              } as never;
            },
          });
        container.rebind<IGitWorkspace>(DI_TYPES.GitWorkspace).toConstantValue(
          createMockGitWorkspace({
            checkoutBranch: () => {},
            headSha: () => CommitSha.of(HEAD_SHA),
            remoteBranchSha: () => CommitSha.of(HEAD_SHA),
            diffAgainst: () => makePatch("src/app.ts"),
            diffWorkingTreeAgainst: () => makePatch("src/app.ts"),
            hasUncommittedChanges: () => true,
            exportPatch: () =>
              makeArtifact(opts.artifactPath ?? "src/app.ts", HEAD_SHA),
            listChangedAndWorkingTreeFiles: () =>
              reviserCalls > 0
                ? (opts.afterReviserPaths ?? opts.initialPaths)
                : opts.initialPaths,
          }),
        );
        container.rebind<IGitPublisher>(DI_TYPES.GitPublisher).toConstantValue(
          createMockGitPublisher({
            applyVerified: () => CommitSha.of(NEXT_SHA),
            push: () => {
              pushCalls += 1;
            },
          }),
        );
        container
          .rebind<IPullRequestPresenter>(DI_TYPES.PullRequestPresenter)
          .toConstantValue(
            createMockPullRequestPresenter({
              setAutoReleaseGateLabel: async () => {},
              removeAiLabel: async () => {},
              postComment: async (_r, _n, body) => {
                prComments.push(body);
              },
            }),
          );
        container
          .rebind<IIssuePresenter>(DI_TYPES.IssuePresenter)
          .toConstantValue(
            createMockIssuePresenter({
              postWaitComment: async (_r, _n, reason) => {
                issueWaitComments.push(reason);
              },
            }),
          );
        container
          .rebind<IKanbanPresenter>(DI_TYPES.KanbanPresenter)
          .toConstantValue(
            createMockKanbanPresenter({ syncIssueLabels: async () => {} }),
          );

        const handler = container.get<IRevisePrHandler>(
          DI_TYPES.RevisePrHandler,
        );
        const ctx = {
          pullRequest: {
            repository: REPO,
            pullRequestNumber: new PullRequestNumber(42),
            linkedIssueNumber: new IssueNumber(1385),
            headBranch: new BranchName("feature/issue-1385"),
            baseBranch: new BranchName("develop"),
            title: new TextVo("feat: test"),
            body: new BodyVo("Closes #1385"),
            labels: [new LabelName("AI")],
            headSha: CommitSha.of(HEAD_SHA),
          },
          prState: ItemStateVo.Open,
          linkedIssue: {
            repository: REPO,
            issueNumber: new IssueNumber(1385),
            state: ItemStateVo.Open,
            title: new TextVo("issue"),
            body: new BodyVo("## Acceptance Criteria\n- [ ] AC 1"),
            labels: [new LabelName("AI"), new LabelName("status:inreview")],
            status: KanbanStatus.InReview,
            impact: RiskImpact.Low,
            severity: RiskSeverity.Low,
          },
          reviews: [
            {
              id: new CountVo(1),
              state: PullRequestReviewStateVo.ChangesRequested,
              body: new BodyVo("Please fix"),
              submittedAt: new TextVo("2026-01-01T00:00:00Z"),
              htmlUrl: null,
              authorAssociation: AuthorAssociationVo.fromNullable("MEMBER"),
              user: ClientActorVo.fromPlain({
                login: "reviewer",
                type: "User",
              }),
            },
          ],
          inlineComments: [],
          config,
        };
        return {
          handler,
          ctx,
          getReviserCalls: () => reviserCalls,
          getCheckerCalls: () => checkerCalls,
          getPushCalls: () => pushCalls,
          prComments,
          issueWaitComments,
        };
      };

      // 1. PR ブランチに sub/.claude/settings.json 差分 -> prepare が EscalatedWait、reviser 0 回、PR にコメント投稿
      const preBlocked = makeReviseContainer({
        initialPaths: ["sub/.claude/settings.json"],
      });
      const prep1 = await preBlocked.handler.prepare(preBlocked.ctx);
      assert.equal(prep1.success, true);
      assert.equal(
        prep1.data?.outcome.equals(RevisePrPrepareOutcomeVo.EscalatedWait),
        true,
      );
      assert.equal(preBlocked.getReviserCalls(), 0);
      assert.ok(prep1.data);
      const apply1 = await preBlocked.handler.apply(
        preBlocked.ctx,
        prep1.data,
        makeArtifact("src/app.ts", HEAD_SHA),
      );
      assert.equal(apply1.success, true);
      assert.equal(
        apply1.data?.outcome.equals(RevisePrOutcomeVo.EscalatedWait),
        true,
      );
      assert.equal(preBlocked.getPushCalls(), 0);
      assert.equal(preBlocked.prComments.length, 1);
      assert.match(
        preBlocked.prComments[0] ?? "",
        /sub\/\.claude\/settings\.json/,
      );

      // 2. reviser 実行中に .claude/settings.local.json が生成された場合 -> ツール付き acceptance-checker 0 回、push 0 回、PR にコメント投稿
      const artDir = mkdtempSync(join(tmpdir(), "revise-mid-guard-"));
      try {
        const midBlocked = makeReviseContainer({
          initialPaths: ["src/app.ts"],
          afterReviserPaths: ["src/app.ts", ".claude/settings.local.json"],
        });
        const ctxWithArt = {
          ...midBlocked.ctx,
          artifactDir: new TextVo(artDir),
        };
        const prep2 = await midBlocked.handler.prepare(ctxWithArt);
        assert.ok(prep2.success && prep2.data);
        const think2 = await midBlocked.handler.think(ctxWithArt, prep2.data);
        assert.equal(think2.success, true);
        assert.equal(midBlocked.getReviserCalls(), 1);
        assert.equal(midBlocked.getCheckerCalls(), 0);

        // apply に agentErrorMessage が伝搬されると push せず PR に理由コメントして Wait
        const patchRaw = JSON.parse(
          readFileSync(resolveRevisePrArtifactPaths(artDir).patchPath, "utf8"),
        ) as { agentErrorMessage?: string };
        assert.match(
          patchRaw.agentErrorMessage ?? "",
          /\.claude\/settings\.local\.json/,
        );
        assert.ok(think2.data);
        const apply2 = await midBlocked.handler.apply(
          {
            ...ctxWithArt,
            agentErrorMessage: new TextVo(patchRaw.agentErrorMessage ?? ""),
          },
          prep2.data,
          think2.data,
        );
        assert.equal(apply2.success, true);
        assert.equal(
          apply2.data?.outcome.equals(RevisePrOutcomeVo.EscalatedWait),
          true,
        );
        assert.equal(midBlocked.getPushCalls(), 0);
        assert.equal(midBlocked.prComments.length, 1);
        assert.match(
          midBlocked.prComments[0] ?? "",
          /\.claude\/settings\.local\.json/,
        );
      } finally {
        rmSync(artDir, { recursive: true, force: true });
      }

      // 3. apply 単体でも protectedGlobs: [] で sub/.mcp.json 変更の push を拒否し PR にコメントする
      const applyGuard = makeReviseContainer({
        initialPaths: ["src/app.ts"],
        artifactPath: "sub/.mcp.json",
      });
      const prep3 = await applyGuard.handler.prepare(applyGuard.ctx);
      assert.ok(prep3.success && prep3.data);
      const apply3 = await applyGuard.handler.apply(
        {
          ...applyGuard.ctx,
          thinkResult: makeSuccessThinkResult(),
        },
        prep3.data,
        makeArtifact("sub/.mcp.json", HEAD_SHA),
      );
      assert.equal(apply3.success, false);
      assert.equal(applyGuard.getPushCalls(), 0);
      assert.equal(applyGuard.prComments.length, 1);
      assert.match(applyGuard.prComments[0] ?? "", /sub\/\.mcp\.json/);
    });

    it("promote-release: 競合解消 (!rebaseClean) 時に対象ファイル差分がある PR は conflict-resolver を起動せず PR にコメントして Wait とし、apply でも AI 競合解消後の対象ファイル push を拒否する", async () => {
      const artDir = mkdtempSync(join(tmpdir(), "promote-guard-"));
      try {
        const container = createContainer({});
        const config = container
          .get<IConfigLogic>(DI_TYPES.ConfigLogic)
          .normalizeConfig({
            guardrails: {
              protectedGlobs: ["package.json"],
              autoRebaseOnConflict: true,
            },
          });
        let conflictResolverCalls = 0;
        let pushCalls = 0;
        let mergeCalls = 0;
        const prComments: string[] = [];

        container.rebind(DI_TYPES.ShellExecutor).toConstantValue(
          new ShellExecutor({
            runFn: (cmd: string) => {
              if (cmd.startsWith("git rebase ") && !cmd.includes("--abort")) {
                throw new Error(
                  "CONFLICT (content): Merge conflict in src/app.ts",
                );
              }
            },
            captureFn: () => BASE_SHA,
          }),
        );
        container
          .rebind<IClaudeRepository>(DI_TYPES.ClaudeRepository)
          .toConstantValue({
            extractJson: <T>(s: string) => JSON.parse(s) as T,
            runAgent: async () => {
              conflictResolverCalls += 1;
            },
            runJson: async () => {
              throw new Error("Should not call runJson");
            },
          });
        container.rebind<IGitWorkspace>(DI_TYPES.GitWorkspace).toConstantValue(
          createMockGitWorkspace({
            checkoutBranch: () => {},
            checkoutCommit: () => {},
            fetchBase: () => {},
            headSha: () => CommitSha.of(HEAD_SHA),
            conflictedFiles: () => ["src/app.ts"],
            listChangedAndWorkingTreeFiles: () => [
              "src/app.ts",
              ".claude/hooks/post.sh",
            ],
          }),
        );
        container.rebind<IGitPublisher>(DI_TYPES.GitPublisher).toConstantValue(
          createMockGitPublisher({
            applyVerified: () => CommitSha.of(NEXT_SHA),
            push: () => {
              pushCalls += 1;
            },
          }),
        );
        container
          .rebind<IPullRequestPresenter>(DI_TYPES.PullRequestPresenter)
          .toConstantValue(
            createMockPullRequestPresenter({
              setAutoReleaseGateLabel: async () => {},
              removeAiLabel: async () => {},
              postComment: async (_r, _n, body) => {
                prComments.push(body);
              },
              squashMerge: async () => {
                mergeCalls += 1;
              },
            }),
          );
        container
          .rebind<IIssuePresenter>(DI_TYPES.IssuePresenter)
          .toConstantValue(
            createMockIssuePresenter({ postWaitComment: async () => {} }),
          );
        container
          .rebind<IKanbanPresenter>(DI_TYPES.KanbanPresenter)
          .toConstantValue(
            createMockKanbanPresenter({ syncIssueLabels: async () => {} }),
          );

        const handler = container.get<IPromoteReleaseHandler>(
          DI_TYPES.PromoteReleaseHandler,
        );
        const promoCtx = createPromoteReleaseContext({
          pullRequest: {
            repository: REPO,
            pullRequestNumber: new PullRequestNumber(55),
            linkedIssueNumber: new IssueNumber(1385),
            headBranch: new BranchName("feature/issue-1385"),
            baseBranch: new BranchName("feature/tag-0.1.0"),
            title: new TextVo("feat: conflict pr"),
            body: new BodyVo("Closes #1385"),
            labels: [
              new LabelName("AI"),
              new LabelName("auto-release:eligible"),
            ],
            headSha: CommitSha.of(HEAD_SHA),
          },
          prState: ItemStateVo.Open,
          linkedIssue: {
            repository: REPO,
            issueNumber: new IssueNumber(1385),
            state: ItemStateVo.Open,
            title: new TextVo("issue"),
            body: new BodyVo("body"),
            labels: [new LabelName("AI"), new LabelName("status:inreview")],
            status: KanbanStatus.InReview,
            impact: RiskImpact.Low,
            severity: RiskSeverity.Low,
          },
          config,
          defaultBranch: new BranchName("develop"),
          mergeable: false,
          mergeableState: "dirty",
          headCiState: HeadCiStateVo.fromNullable("success"),
          hasAnthropicAuth: true,
          artifactDir: artDir,
        });

        // 1. prepare 時点で競合 + 対象ファイル差分検出 -> EscalatedWait、conflict-resolver 0 回、apply で PR コメント
        const prep = await handler.prepare(promoCtx);
        assert.equal(prep.success, true);
        assert.equal(
          prep.data?.outcome.equals(
            PromoteReleasePrepareOutcomeVo.EscalatedWait,
          ),
          true,
        );
        assert.equal(conflictResolverCalls, 0);
        assert.ok(prep.data);
        const escApply = await handler.apply(promoCtx, prep.data, null);
        assert.equal(escApply.success, true);
        assert.equal(
          escApply.data?.outcome.equals(PromoteReleaseOutcomeVo.EscalatedWait),
          true,
        );
        assert.equal(prComments.length, 1);
        assert.match(prComments[0] ?? "", /\.claude\/hooks\/post\.sh/);

        // 2. apply 段階での AI 競合解消パッチ (!rebaseClean) に対象ファイルが含まれる場合も push / merge を拒否し PR にコメント
        prComments.length = 0;
        const readyPrepared = {
          outcome: PromoteReleasePrepareOutcomeVo.Ready,
          directMergeError: new TextVo(""),
          rebaseClean: new FlagVo(false),
          conflictedFiles: [new TextVo("src/app.ts")],
          baseSha: CommitSha.of(BASE_SHA),
          expectedRemote: CommitSha.of(HEAD_SHA),
          result: null,
          contextJson: new TextVo("{}"),
        };
        const blockedApply = await handler.apply(
          {
            ...promoCtx,
            thinkResult: makeSuccessThinkResult(),
          },
          readyPrepared,
          makeArtifact("sub/.mcp.json", BASE_SHA),
        );
        assert.equal(blockedApply.success, false);
        assert.equal(pushCalls, 0);
        assert.equal(mergeCalls, 0);
        assert.equal(prComments.length, 1);
        assert.match(prComments[0] ?? "", /sub\/\.mcp\.json/);
      } finally {
        rmSync(artDir, { recursive: true, force: true });
      }
    });

    it("EvaluateGateHandler (Gate 2): decision.enabled: false 時に対象ファイル差分または base 取得失敗がある場合は review-judge を起動せず Wait となり PR に理由がコメントされ、差分がない PR は通常どおり review-judge を実行する", async () => {
      const runGate2Scenario = async (scenario: {
        workspacePaths?: string[];
        fetchThrows?: boolean;
        changedFile: string;
      }) => {
        const container = createContainer({});
        const config = container
          .get<IConfigLogic>(DI_TYPES.ConfigLogic)
          .normalizeConfig({
            guardrails: {
              protectedGlobs: ["package.json"],
              decision: { enabled: false },
            },
          });
        let judgeCalls = 0;
        const prComments: string[] = [];
        const syncedStatuses: string[] = [];

        container
          .rebind(DI_TYPES.ShellExecutor)
          .toConstantValue(
            new ShellExecutor({ runFn: () => {}, captureFn: () => "" }),
          );
        container
          .rebind<IClaudeRepository>(DI_TYPES.ClaudeRepository)
          .toConstantValue({
            extractJson: <T>(s: string) => JSON.parse(s) as T,
            runAgent: async () => {},
            runJson: async <T>() => {
              judgeCalls += 1;
              return {
                impact: "Low",
                severity: "Low",
                spec_aligned: true,
                reason: "LGTM",
              } as T;
            },
          });
        container.rebind<IGitWorkspace>(DI_TYPES.GitWorkspace).toConstantValue(
          createMockGitWorkspace({
            fetchBase: () => {
              if (scenario.fetchThrows) {
                throw new Error("fatal: couldn't find remote ref develop");
              }
            },
            numstatAgainst: () => `1\t0\t${scenario.changedFile}\n`,
            diffAgainst: () => makePatch(scenario.changedFile),
            listChangedAndWorkingTreeFiles: () => {
              if (scenario.fetchThrows) {
                throw new Error("fatal: couldn't find remote ref develop");
              }
              return scenario.workspacePaths ?? [scenario.changedFile];
            },
          }),
        );
        container
          .rebind<IPullRequestPresenter>(DI_TYPES.PullRequestPresenter)
          .toConstantValue(
            createMockPullRequestPresenter({
              recordCheckRun: async () => true,
              setAutoReleaseGateLabel: async () => {},
              removeAiLabel: async () => {},
              postComment: async (_r, _n, body) => {
                prComments.push(body);
              },
            }),
          );
        container
          .rebind<IIssuePresenter>(DI_TYPES.IssuePresenter)
          .toConstantValue(
            createMockIssuePresenter({
              renderReviewGateComment: (inp) => inp.aiReason.getValue(),
              postWaitComment: async () => {},
              postComment: async () => {},
              addLabels: async () => {},
            }),
          );
        container
          .rebind<IKanbanPresenter>(DI_TYPES.KanbanPresenter)
          .toConstantValue(
            createMockKanbanPresenter({
              syncIssueLabels: async (req) => {
                if (req.status) syncedStatuses.push(req.status.getValue());
              },
            }),
          );

        const handler = container.get<IEvaluateGateHandler>(
          DI_TYPES.EvaluateGateHandler,
        );
        const evalCtx: EvaluateGateReloadableContext =
          createEvaluateGateContext({
            pullRequest: {
              repository: REPO,
              pullRequestNumber: new PullRequestNumber(77),
              linkedIssueNumber: new IssueNumber(1385),
              headBranch: new BranchName("feature/issue-1385"),
              baseBranch: new BranchName("develop"),
              title: new TextVo("feat: gate2"),
              body: new BodyVo("Closes #1385"),
              labels: [new LabelName("AI")],
              headSha: CommitSha.of(HEAD_SHA),
            },
            linkedIssue: {
              repository: REPO,
              issueNumber: new IssueNumber(1385),
              state: ItemStateVo.Open,
              title: new TextVo("issue"),
              body: new BodyVo("body"),
              labels: [new LabelName("AI"), new LabelName("status:inreview")],
              status: KanbanStatus.InReview,
              impact: RiskImpact.Low,
              severity: RiskSeverity.Low,
            },
            config,
          });

        const thinkRes = await handler.think(evalCtx);
        assert.ok(thinkRes.success && thinkRes.data);
        const applyRes = await handler.apply(
          evalCtx,
          JSON.parse(serializeEvaluateGateThinkResult(thinkRes.data)),
        );
        assert.equal(applyRes.success, true);
        return {
          verdict: thinkRes.data.verdict.getValue(),
          judgeCalls,
          prComments,
          syncedStatuses,
        };
      };

      // 1. 対象ファイル (sub/.mcp.json) 差分あり -> judge 0 回、Wait、PR コメントあり
      const blocked = await runGate2Scenario({ changedFile: "sub/.mcp.json" });
      assert.equal(blocked.verdict, "wait");
      assert.equal(blocked.judgeCalls, 0);
      assert.equal(
        blocked.syncedStatuses.includes(KanbanStatus.Wait.getValue()),
        true,
      );
      assert.equal(blocked.prComments.length, 1);
      assert.match(blocked.prComments[0] ?? "", /sub\/\.mcp\.json/);

      // 2. base 取得失敗 -> fail-closed で judge 0 回、Wait、PR コメントあり
      const fetchFailed = await runGate2Scenario({
        changedFile: "src/clean.ts",
        fetchThrows: true,
      });
      assert.equal(fetchFailed.verdict, "wait");
      assert.equal(fetchFailed.judgeCalls, 0);
      assert.equal(
        fetchFailed.syncedStatuses.includes(KanbanStatus.Wait.getValue()),
        true,
      );
      assert.equal(fetchFailed.prComments.length, 1);

      // 3. 対象ファイルの差分がない PR -> 従来どおり judge が 1 回起動して approve
      const clean = await runGate2Scenario({ changedFile: "src/clean.ts" });
      assert.equal(clean.verdict, "approve");
      assert.equal(clean.judgeCalls, 1);
      assert.equal(clean.prComments.length, 0);
    });

    it("GitWorkspace および各ハンドラの検証・ガード拒否例外が core の AppError / ErrorCode を使用して伝播する", () => {
      const container = createContainer({});
      container
        .rebind(DI_TYPES.ShellExecutor)
        .toConstantValue(
          new ShellExecutor({ runFn: () => {}, captureFn: () => "" }),
        );
      const workspace = container.get<IGitWorkspace>(DI_TYPES.GitWorkspace);

      assert.throws(
        () => workspace.listChangedAndWorkingTreeFiles(new BranchName("   ")),
        (err: unknown) =>
          err instanceof AppError &&
          err.code === ErrorCode.ValidationError &&
          /Invalid base branch name/.test(err.message),
      );
      assert.throws(
        () =>
          workspace.listChangedAndWorkingTreeFiles(new BranchName("develop"), {
            head: CommitSha.of("not-a-sha"),
          }),
        (err: unknown) =>
          err instanceof AppError &&
          err.code === ErrorCode.ValidationError &&
          /Invalid head commit SHA/.test(err.message),
      );
    });
  });
});
