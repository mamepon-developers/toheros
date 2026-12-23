/**
 * Workflow default values (config, branches, PR titles, Markdown markers, guardrails, Claude CLI, GitHub API).
 * Values mirror `src/core/constants.ts` exactly; this module must not depend on `src/`.
 */
/** `tracker.provider` の既定値（従来動作と同一の GitHub）。 */
export const DEFAULT_TRACKER_PROVIDER = "github" as const;
export const DEFAULT_CONFIG_PATH = ".github/toheros.json";
/** 旧設定ファイル名（後方互換フォールバック用。新パスが無い場合のみ読む）。 */
export const LEGACY_CONFIG_PATH = ".github/ai-loop.config.json";
/** 改名前の中間ファイル名（現行リポジトリの実ファイル。後方互換フォールバック用）。 */
export const PREVIOUS_CONFIG_PATH = ".github/toheros.config.json";
/** 探索順（新 → 旧）の設定ファイル候補。 */
export const CONFIG_PATH_CANDIDATES: readonly string[] = [
  DEFAULT_CONFIG_PATH,
  PREVIOUS_CONFIG_PATH,
  LEGACY_CONFIG_PATH,
];
export const DEFAULT_BASE_BRANCH = "develop";
export const DEFAULT_OUTPUT_LANGUAGE = "Japanese";
export const DEFAULT_DISPLAY_LOCALE = "ja";
export const DEFAULT_PACKAGE_MANAGER = "pnpm@10.11.0";

export const AI_ISSUE_BRANCH_PREFIX = "ai/issue-";
export const AI_PROJECT_BRANCH_PREFIX = "ai/project-";
export const BRANCH_PATTERN_ISSUE_NUMBER_PLACEHOLDER = "{{ISSUE_NUMBER}}";
export const DEFAULT_PROJECT_BASE_BRANCH_PATTERN = `${AI_PROJECT_BRANCH_PREFIX}${BRANCH_PATTERN_ISSUE_NUMBER_PLACEHOLDER}`;
export const DEFAULT_ISSUE_BRANCH_PATTERN = `${AI_ISSUE_BRANCH_PREFIX}${BRANCH_PATTERN_ISSUE_NUMBER_PLACEHOLDER}`;

export const DEFAULT_ISSUE_PR_TITLE_TEMPLATE =
  "feat: {{ISSUE_TITLE}} (#{{ISSUE_NUMBER}})";
export const DEFAULT_PROJECT_INTEGRATION_PR_TITLE_TEMPLATE =
  "TaskGroup #{{ISSUE_NUMBER}}: 統合ブランチ {{HEAD_BRANCH}} を {{BASE_BRANCH}} へマージ";
export const DEFAULT_PROJECT_INTEGRATION_PR_TITLE_TEMPLATE_EN =
  "TaskGroup #{{ISSUE_NUMBER}}: Merge integration branch {{HEAD_BRANCH}} into {{BASE_BRANCH}}";
export const DEFAULT_PARENT_PROJECT_INTEGRATION_PR_TITLE_TEMPLATE =
  "ProjectGroup #{{ISSUE_NUMBER}}: 統合ブランチ {{HEAD_BRANCH}} を {{BASE_BRANCH}} へマージ";
export const DEFAULT_PARENT_PROJECT_INTEGRATION_PR_TITLE_TEMPLATE_EN =
  "ProjectGroup #{{ISSUE_NUMBER}}: Merge integration branch {{HEAD_BRANCH}} into {{BASE_BRANCH}}";

export const SPEC_GENERATED_MARKER = "<!-- ai-spec-generated -->";
/** 親リポジトリへ起票する Issue 本文の発見元行の固定キー（ロケール非依存）。 */
export const DISCOVERED_FROM_KEY = "Discovered-From";
/**
 * 発見元の行（`Discovered-From: <owner>/<repo>`）。引用記号・見出し・太字ラベル（作成者メモ）が
 * 前置された形式にも一致する。第 1 キャプチャがリポジトリ slug。
 */
export const DISCOVERED_FROM_LINE_PATTERN = new RegExp(
  `^[ \\t]*(?:(?:>|#{1,6})[ \\t]*)*(?:\\*\\*[^*\\n]+\\*\\*[ \\t]*[:：][ \\t]*)?${DISCOVERED_FROM_KEY}:[ \\t]*([\\w.-]+/[\\w.-]+)[ \\t\\r]*$`,
  "gm",
);
export const PROJECT_DECOMPOSED_MARKER = "<!-- ai-project-decomposed -->";
export const PROJECT_SYNCED_MARKER = "<!-- ai-project-synced -->";
export const SYNC_PARENT_MARKER_PREFIX = "<!-- ai-sync-parent:";
export const SYNC_CHILD_MARKER_PREFIX = "<!-- ai-sync-child:";
export const PR_SECTION_START_MARKER = "<!-- ai-pr-link-start -->";
export const PR_SECTION_END_MARKER = "<!-- ai-pr-link-end -->";
export const CHILD_PR_LINKS_START_MARKER = "<!-- ai-child-pr-links-start -->";
export const CHILD_PR_LINKS_END_MARKER = "<!-- ai-child-pr-links-end -->";
export const UNIFIED_PR_SECTION_START_MARKER =
  "<!-- toheros:pr-section:start -->";
export const UNIFIED_PR_SECTION_END_MARKER = "<!-- toheros:pr-section:end -->";
/** 親本文に分割単位キーと子 Issue 番号の対応を記録する管理ブロック。 */
export const PARENT_SPLIT_START_MARKER = "<!-- toheros:parent-split:start -->";
export const PARENT_SPLIT_END_MARKER = "<!-- toheros:parent-split:end -->";
export const HUMAN_DECISION_COMMENT_MARKER = "<!-- toheros:human-decision -->";
/** 修正対応済みを示す Check Run 名（external_id = 対応したレビュー ID）。 */
export const REVISION_CHECK_RUN_NAME = "toheros/revision";
/** Gate 2 判定結果の Check Run 名。 */
export const GATE2_CHECK_RUN_NAME = "toheros/gate2";
export const REVISION_SUMMARY_COMMENT_MARKER =
  "<!-- toheros:revision-summary -->";
export const PROJECT_INTEGRATION_PR_LINE_MARKER =
  "<!-- toheros:project-integration-pr -->";
export const META_PATH_NOTICE_START_MARKER =
  "<!-- toheros:meta-path-notice:start -->";
export const META_PATH_NOTICE_END_MARKER =
  "<!-- toheros:meta-path-notice:end -->";
export const META_PATH_WAIT_MARKER_PREFIX = "<!-- toheros:meta-path-wait:";

/**
 * PR 本文から紐づく Issue 参照を検出する共通パターン。
 * GitHub のクローズキーワード 9 種（close/closes/closed/fix/fixes/fixed/resolve/resolves/resolved）と
 * 後方互換の `Refs` / `Issue` を大文字小文字を区別せず認識し、先頭の `- ` 箇条書きやキーワード直後の `:`・後続タイトル文言も許容する。
 * `g` フラグ付きのため `String#matchAll` で使用すること（matchAll は内部で複製するため lastIndex 状態を持ち越さない）。
 */
export const LINKED_ISSUE_REFERENCE_PATTERN =
  /(?:^-\s+|\b)(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?|refs|issue)\s*:?\s+#(\d+)\b/gim;

/** `issueKeyPrefix`（例: `PROJ`）指定時に `- Refs PROJ-123 <タイトル>` / `Refs PROJ-123` 形式を抽出する正規表現を生成する。未指定時は `#123` 形式。 */
export const buildLinkedIssueReferencePattern = (
  issueKeyPrefix?: string | null,
): RegExp => {
  const prefix = String(issueKeyPrefix ?? "").trim();
  if (!prefix) return new RegExp(LINKED_ISSUE_REFERENCE_PATTERN.source, "gim");
  const escaped = prefix.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(
    `(?:^-\\s+|\\b)(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?|refs|issue)\\s*:?\\s+${escaped}-(\\d+)\\b`,
    "gim",
  );
};

export const DEFAULT_MAX_CHANGED_FILES = 12;
export const DEFAULT_MAX_CHANGED_LINES = 400;
export const DEFAULT_MAX_REVIEW_ITERATIONS = 3;
export const DEFAULT_AUTO_REBASE_ON_CONFLICT = true;
export const DEFAULT_MAX_OPEN_AI_BACKLOG_ISSUES = 2;
export const DEFAULT_PROTECTED_GLOBS: readonly string[] = [
  ".github/**",
  "CLAUDE.md",
  ".claude/**",
  "prompts/**",
  "**/Dockerfile",
  "package.json",
  "pnpm-lock.yaml",
  "package-lock.json",
];

/**
 * CI やビルドの実行内容を定義するファイル群（draft PR でも pull_request CI 等で実行される恐れがあるため push せず Wait にする）。
 */
export const EXECUTION_DEFINITION_GLOBS: readonly string[] = [
  ".github/**",
  "**/.github/**",
  ".gitlab-ci.yml",
  ".circleci/**",
  "Jenkinsfile",
  "azure-pipelines.yml",
  "Dockerfile",
  "**/Dockerfile",
  "Dockerfile.*",
  "**/Dockerfile.*",
  "docker-compose*.yml",
  "docker-compose*.yaml",
  "**/docker-compose*.yml",
  "**/docker-compose*.yaml",
  "compose*.yml",
  "compose*.yaml",
  "**/compose*.yml",
  "**/compose*.yaml",
  "Makefile",
  "**/Makefile",
  "package.json",
  "**/package.json",
  "pnpm-lock.yaml",
  "**/pnpm-lock.yaml",
  "pnpm-workspace.yaml",
  "**/pnpm-workspace.yaml",
  "package-lock.json",
  "**/package-lock.json",
  "yarn.lock",
  "**/yarn.lock",
  "npm-shrinkwrap.json",
  "**/npm-shrinkwrap.json",
  "bun.lock",
  "**/bun.lock",
  "bun.lockb",
  "**/bun.lockb",
  ".npmrc",
  "**/.npmrc",
  ".yarnrc*",
  "**/.yarnrc*",
  "Cargo.toml",
  "**/Cargo.toml",
  "Cargo.lock",
  "**/Cargo.lock",
  "go.mod",
  "**/go.mod",
  "go.sum",
  "**/go.sum",
  "pyproject.toml",
  "**/pyproject.toml",
  "poetry.lock",
  "**/poetry.lock",
  "uv.lock",
  "**/uv.lock",
  "Gemfile",
  "**/Gemfile",
  "Gemfile.lock",
  "**/Gemfile.lock",
];

/**
 * プロンプト入力・レビュー起動として信頼する GitHub の `author_association`。
 * Public リポジトリでは誰でもコメント／レビューを投稿できるため、書き込み権限を持つ
 * OWNER / MEMBER / COLLABORATOR 以外の入力は AI エージェントへ渡さない（プロンプトインジェクション対策）。
 */
export const TRUSTED_AUTHOR_ASSOCIATIONS: readonly string[] = [
  "OWNER",
  "MEMBER",
  "COLLABORATOR",
];

/** Gate 3 のラベル付与者として許可するリポジトリ権限（OWNER / MEMBER / COLLABORATOR 相当の書き込み権限）。 */
export const TRUSTED_COLLABORATOR_PERMISSIONS: readonly string[] = [
  "admin",
  "maintain",
  "write",
];

/** 未信頼の作成者の Issue 本文・タイトルの代わりにプロンプトへ渡す固定文言。 */
export const UNTRUSTED_ISSUE_PLACEHOLDER = "(未信頼の作成者のため本文を除外)";

/** パッケージマネージャのキャッシュ解決対象となるロックファイル一覧。 */
export const PACKAGE_MANAGER_LOCKFILES = [
  { manager: "pnpm", lockfile: "pnpm-lock.yaml" },
  { manager: "yarn", lockfile: "yarn.lock" },
  { manager: "npm", lockfile: "package-lock.json" },
] as const;

/** ワークスペース上の存在検査対象となるロックファイル名一覧。 */
export const LOCKFILES = [
  "pnpm-lock.yaml",
  "yarn.lock",
  "package-lock.json",
  "npm-shrinkwrap.json",
] as const;

/** 品質ゲート失敗メッセージの末尾切り詰め上限文字数。 */
export const QUALITY_GATE_DETAIL_MAX_CHARS = 3000;

/**
 * AI エージェント（Claude Code CLI）および AI が生成したコードを実行する品質ゲート等の
 * 子プロセスへ引き継がない機微な環境変数名（完全一致）。
 */
export const SENSITIVE_ENV_KEYS: readonly string[] = [
  "GH_TOKEN",
  "GITHUB_TOKEN",
  "PROJECT_PAT",
  "GH_APP_PRIVATE_KEY",
  "ACTIONS_ID_TOKEN_REQUEST_TOKEN",
  "ACTIONS_ID_TOKEN_REQUEST_URL",
  "ACTIONS_RUNTIME_TOKEN",
  "ACTIONS_RUNTIME_URL",
  "ACTIONS_CACHE_URL",
  "ACTIONS_RESULTS_URL",
  "DEPLOY_SSH_HOST",
  "DEPLOY_SSH_USER",
  "DEPLOY_SSH_KEY",
  "DEPLOY_SSH_COMMAND",
];

/** 名前の末尾がこれらに一致する環境変数も機微情報として除去する（例: `NPM_TOKEN`, `FOO_SECRET`）。 */
export const SENSITIVE_ENV_SUFFIX_PATTERN =
  /(?:^|_)(?:TOKEN|PAT|SECRET|PASSWORD|PRIVATE_KEY)$/i;

export const CLAUDE_TOOLS_READONLY = "Read,Glob,Grep";
export const CLAUDE_TOOLS_NONE = "";
export const CLAUDE_TOOLS_JUDGE = "Read,Glob,Grep";
export const CLAUDE_TOOLS_AGENT_WRITE =
  "Read,Write,Edit,MultiEdit,Glob,Grep,Bash";

export const CLAUDE_MAX_TURNS = {
  DEFAULT_JSON: 12,
  SPEC_WRITER: 15,
  PROJECT_DECOMPOSER: 20,
  IMPLEMENTER: 50,
  PR_REVISER: 50,
  CONFLICT_RESOLVER: 15,
  ACCEPTANCE_CHECKER: 15,
  REVISION_SUMMARIZER: 6,
  REVIEW_JUDGE: 8,
  ISSUE_DISCOVERER: 12,
} as const;

/** 軽量プロファイル（docs / README 差分翻訳 / 初回軽微指摘修正）エージェントの最大ターン数。 */
export const CLAUDE_MAX_TURNS_LIGHT_AGENT = 15;

export const CLAUDE_EFFORT_LEVELS = {
  LOW: "low",
  MIDDLE: "",
  HIGH: "high",
} as const;

/** `test-only` を軽量プロファイルへ振り分ける変更候補ファイル数の上限。 */
export const LIGHT_TEST_ONLY_MAX_CANDIDATE_PATHS = 3;
/** `revise-pr` 初回の軽微な指摘修正（`refactor` かつ `Low×Low`）を軽量プロファイルへ振り分ける変更候補ファイル数の上限。 */
export const LIGHT_REVISE_REFACTOR_MAX_CANDIDATE_PATHS = 2;

/** ツール無効（差分埋め込み済み）ステージの最大ターン数。 */
export const CLAUDE_MAX_TURNS_TOOLLESS = 1;

export const CLAUDE_DEFAULT_MODELS = {
  specWriter: "sonnet",
  projectDecomposer: "sonnet",
  implementer: "sonnet",
  prReviser: "sonnet",
  conflictResolver: "sonnet",
  reviewJudge: "haiku",
  specDecider: "haiku",
  implementDecider: "haiku",
  reviseDecider: "haiku",
  acceptanceChecker: "haiku",
  revisionSummarizer: "haiku",
  issueDiscoverer: "haiku",
} as const;

export type ClaudeRoleKey = keyof typeof CLAUDE_DEFAULT_MODELS;

export const CLAUDE_ROLE_KEYS = Object.keys(
  CLAUDE_DEFAULT_MODELS,
) as readonly ClaudeRoleKey[];

export const RETRYABLE_HTTP_STATUS_CODES = [
  408, 429, 500, 502, 503, 504,
] as const;
export const DEFAULT_GITHUB_MAX_RETRIES = 3;
export const DEFAULT_GITHUB_RETRY_BASE_DELAY_MS = 1_000;
export const DEFAULT_GITHUB_RETRY_MAX_DELAY_MS = 15_000;

export const GITHUB_MAX_PER_PAGE = 100;
export const SUB_ISSUES_QUERY_LIMIT = 100;
export const RELEASE_ISSUES_QUERY_LIMIT = 10;
export const AI_BACKLOG_ISSUES_QUERY_LIMIT = 20;
export const RECENT_ISSUES_DISCOVERY_LIMIT = 25;
export const PROJECT_V2_FIELDS_QUERY_LIMIT = 50;
export const PROJECT_V2_ISSUE_LABELS_LIMIT = 50;
export const MAX_BOARD_ITEMS_PAGES = 10;
/** `addProjectV2ItemById` が already exists で失敗した後の projectItems 再検索の試行回数と線形バックオフ基準（read replica 遅延対策）。 */
export const PROJECT_ITEM_RESEARCH_ATTEMPTS = 3;
export const PROJECT_ITEM_RESEARCH_BACKOFF_MS = 500;
export const REPO_PROJECTS_V2_QUERY_LIMIT = 20;

export const GITHUB_API_BASE_URL = "https://api.github.com";
export const GITHUB_GRAPHQL_URL = `${GITHUB_API_BASE_URL}/graphql`;
export const GITHUB_API_VERSION = "2022-11-28";
export const GITHUB_ACCEPT_HEADER = "application/vnd.github+json";
export const GITHUB_USER_AGENT = "toheros-engine";
export const HTTP_STATUS_NO_CONTENT = 204;
export const HTTP_STATUS_FORBIDDEN = 403;
export const MS_PER_SECOND = 1_000;
export const MAX_GRAPHQL_ERROR_PREVIEW_CHARS = 500;
export const COREPACK_NPM_PACKAGE = "corepack@latest";
export const CLAUDE_CODE_NPM_PACKAGE = "@anthropic-ai/claude-code";
/** Claude Code CLI のキャッシュ先（`$HOME` からの相対サフィックス）。 */
export const CLAUDE_CLI_CACHE_DIR_SUFFIX = "/.cache/toheros/claude-cli";
export const SHELL_CAPTURE_MAX_BUFFER_BYTES = 25 * 1024 * 1024;
/** `ShellExecutor.defaultRun` が失敗時に例外メッセージへ付与する出力末尾の最大バイト数。 */
export const SHELL_RUN_ERROR_TAIL_MAX_BYTES = 32 * 1024;
