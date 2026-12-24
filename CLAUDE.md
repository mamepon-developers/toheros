# CLAUDE.md — `Toheros` (`mamepon-developers/toheros`) Engineering Guidelines

Claude Code が本リポジトリ（`toheros` 自身）で自律調査・Project タスク分割・自動実装・差分監査を行う際の規約。Node.js 24 + `tsx` + InversifyJS（`inversify` + `reflect-metadata`）。ビルド成果物生成ステップはない。

## 1. 必須品質ゲートコマンド
コード変更後はルートで以下をすべてエラーゼロで通すこと。`pnpm lint:check` は `.github/workflows/lint.yml` の CI でも検査される。

```bash
pnpm lint        # Biome による自動整形・自動修正 (biome check --write . && biome format --write .)
pnpm lint:check  # Biome による Lint / フォーマット検査 (biome check .)
pnpm typecheck   # 型チェック (tsc --noEmit)
pnpm test        # 単体テスト実行 (node --import tsx --test tests/*.test.ts)
```

- 反復確認は単体実行で絞る: `node --import tsx --test tests/<対象>.test.ts`
- 最終確認は `pnpm lint` → `pnpm lint:check` → `pnpm typecheck` → `pnpm test` の順（AI 自動実装の `commands.lint` は `pnpm lint:check`）。

## 2. レイヤー構成と依存方向
`core/`（独立基盤）+ `src/` の 6 レイヤー。各層は `interfaces/I*.ts`（抽象）と `implement/*.ts`（`@injectable()` 具象）に分離する。

| 層 | 役割 | 依存してよい先 | 禁止事項 |
| :-- | :-- | :-- | :-- |
| `core/` | VO / DTO / 定数 / エラー / 低レベル utility | 他の `core/` のみ | `src/` への依存 |
| `src/router/` | 起動受付（`Client -> Handler`）。`IClientRunContext` を優先し、不足分のみ `IClient*Api` で補完して VO/DTO 化し `I*Handler` を起動 | `core/`、`client/interfaces`、`handler/interfaces` | GitHub API・GraphQL・`GITHUB_*` 直接参照、カンバン状態の読み取り |
| `src/handler/` | ワークフロー進行・`Wait` 退避・親 Project 統合の司令塔 | `core/`、`I*Logic` / `IClaudeRepository` / `I*Presenter` | 他層 `implement/*` の import、外部 I/O の直接実装（Git シェルは `ShellExecutor` 経由で可） |
| `src/presenter/` | テンプレート整形と Issue / PR / ラベル / カンバン / 出力の更新（`Handler -> Client`） | `core/`、`IClient*` と `Client*` DTO（`core/entities/dto/ClientDto.ts`） | GitHub API・GraphQL・`GITHUB_*` 直接参照 |
| `src/client/` | トラッカー・CI 基盤アダプタ。`implement/GitHub*.ts` に GitHub 固有処理を閉じ込める | `core/`、自身の `interfaces/` | 他層（router / handler / presenter / repository / logic）への依存 |
| `src/repository/` | Claude 接続専任（OIDC 認証、Claude Code CLI 実行） | `core/` | 他の責務の追加（保護パス） |
| `src/logic/` | 純粋関数クラス群（`Handler <-> Logic`） | `core/` | FS / HTTP / Shell / `process.env` 等の外部 I/O。必ず `tests/` で単体テスト |

- 具象クラスは他層の `implement/*` を import せず、`interfaces/I*.ts` と `core/` のみ参照する（依存性の逆転）。
- `src/stages/`: `.github/workflows/reusable-*.yml` の薄い起動シム。`ensureEngineTsconfig` 後に `src/di.config.ts` の `runWorkflowStage` へ委譲し、コンテナ構築・`IWorkflowRouter` 解決は Composition Root に集約する。
- `core/entities/`: `vo/`（不変 `ValueObject<T>` と `IssueNumber` 等のドメイン VO）、`dto/`（VO と `readonly` プロパティの DTO。トラッカー非依存の `Client*` は `ClientDto.ts`）、`constants/`・`errors/`（`AppError` / `LogicResult<T>`）、`utility/`（`Paths`, `Logger`, `TemplateRenderer`, `GitHubHttpClient`, `ShellExecutor`）。
- **Logger と `LOG_LEVEL`**: `Logger` / `ILogger` / `LogFormatter` / `LogRecord` は `core/entities/utility/`（レベル定数は `core/entities/constants/LogLevelConst.ts`）に置き、`src/` へは依存しない。`src/` の各層へは `DI_TYPES.Logger` でコンストラクタ注入し、`console.*` を直接呼ばず JSON Lines + GitHub Actions ワークフローコマンド（`::error::` / `::warning::` / `::debug::`）形式で出力する（`cost-dashboard.sh` が機械抽出する `[claude-usage]` 行および `::add-mask::` 行のみ `process.stdout.write` で生出力する）。環境変数 `LOG_LEVEL`（既定 `INFO`）の参照は Composition Root（`src/di.config.ts`）のみに限定する。
- **DTO は `core/entities/dto/` に集約**し、`src/` 配下に `*Dto` 型宣言や `dto/` ディレクトリを新設しない（`tests/dto-vo-only.test.ts` が静的検査）。
- **命名**: 中立なインターフェース・DTO は `IClient*` / `Client*`（例 `IClientIssueApi`, `ClientIssueDto`）、GitHub 依存の具象は `GitHub*`（例 `GitHubIssueApi`, `GitHubActionsRunContext`）。
- `GitHubHttpClient` / `IGitHubHttpClient` / `GitHubHttpError` を参照してよいのは `src/client/implement/**` と `src/di.config.ts` のみ。
- Git シェルコマンド（`fetch` / `rebase` / `diff` / `commit` / `push` 等）は client 層に移さない。
- `prompts/*.md`・`templates/github/**`・`templates/caller-repo/{shared,child,parent}/**`（導入先スターターおよび本リポジトリ共通呼び出し資産の生成元。生成物の共通 `.github/workflows/*.yml` 等は直接編集せず、元ファイル編集後に `pnpm build:templates` で再生成する）は仕様・設定項目の変更時に `README.md`（日本語のみ。`README.en.md` は編集禁止）と整合させる。

## 3. 変更時チェックリスト
- [ ] 新規具象は `src/di.config.ts` にバインドし、`src/DITypes.ts` に識別子を追加した
- [ ] 相対 import に `.ts` 拡張子を付けた（例 `../../../core/entities/vo/index.ts`）
- [ ] 型のみの import は `import type`（`verbatimModuleSyntax: true`）
- [ ] 新規テストケースを `tests/*.test.ts` に追加した（既存ファイル・`it()` / `test()` は削除しない）
- [ ] 仕様書スコープ外のリファクタリング・無関係な整形を含めていない
- [ ] `README.en.md` 等の英語 Markdown を変更対象に含めていない（ドキュメント更新は `README.md` のみ）
- [ ] 保護パスを変更していない／変更規模が上限内
- [ ] §1 の品質ゲートがすべて通った

## 4. ブランチ運用・リスク判定・保護領域
**`.github/toheros.config.json` が正**（値の二重管理をしないこと。以下は主要値）。
- ブランチ: `branches.*` に従う。親 `Project` 統合は `feature/base-issue-<親Issue番号>`、単体／子 Issue は `feature/issue-<Issue番号>`。
- 自動実装対象は `AI` ラベル付きで、`(Impact, Severity)` が `guardrails.gate1.riskMatrix` で許可されたセル（`Low×Low` / `Low×Medium` / `Medium×Low` / `Medium×Medium`。`gate2` は `Medium×Medium` 不可、`gate3` 自動マージは `Low×Low` のみ）のみ。
- 規模上限: `gate1`（仕様・分割見積もり）25 ファイル / 500 行、`gate2`（PR 実差分監査）40 ファイル / 800 行、`gate3`（自動マージ）25 ファイル / 500 行。
- 変更禁止（`guardrails.protectedGlobs`）: `.github/**`、`CLAUDE.md`、`.claude/**`、`prompts/**`、`**/Dockerfile`、`package.json`、ロックファイル、`templates/caller-repo/*/.github/workflows/**`、`core/entities/utility/ShellExecutor.ts`、`core/entities/utility/UntrustedExecution.ts`、`src/repository/**`、`src/router/implement/WorkflowRouter.ts`。`templates/caller-repo/*/.github/` のそれ以外は編集可。

## 5. 本リポジトリ固有のドキュメント規約（英語 Markdown 編集禁止）
- **`README.en.md` 等の英語 Markdown ファイルは直接編集・変更しないこと**。`README.en.md` は `develop` ブランチへの `README.md` 更新 push を契機に `.github/workflows/translate-readme.yml`（`src/stages/translate-readme.ts`）が自動差分翻訳・直接コミットする生成物であり、手動更新や PR での同時編集は競合と不要なトークン消費の原因になる。
- **全ステージ共通の禁止事項**: Issue 仕様策定（`write-spec`）・Project タスク分割（`decompose-project`）・自律実装（`implement`）・PR 修正（`revise-pr`）・課題発見（`deploy-and-discover`）のいずれにおいても、`README.en.md` を変更対象ファイル・分割子 Issue・受け入れ条件に含めず、ドキュメント更新が必要な場合は日本語の **`README.md` のみ** を変更対象とすること（`translate-readme` ステージが指定された一時出力先ファイルへ翻訳結果を書き出す処理のみ例外）。
- 多言語テンプレート資産（`templates/github/en/**`・`templates/locales/en/**`・`templates/caller-repo/shared/.github/ISSUE_TEMPLATE/task-spec.en.md`）についても、テンプレートのプレースホルダー追加・変更に伴う全ロケール整合が明示的に必要な場合を除き、英語 Markdown を不要に変更しないこと。
