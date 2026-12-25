# Changelog

このプロジェクトの主な変更点を記録します。形式は [Keep a Changelog 1.1.0](https://keepachangelog.com/ja/1.1.0/) に、版数は [Semantic Versioning](https://semver.org/lang/ja/) に基づきます。

- 各版の「破壊的変更」は、利用者の設定キー・出力形式の削除や意味変更、公開契約（Reusable Workflow の入力など）の非互換変更があるかを示します。
- 各版の「呼び出し側の更新」は、呼び出し側ワークフロー（`templates/caller-repo/**`）の差し替えが必要かを示します。設定キーやラベルの変更は「破壊的変更」で示します。
- 版数見出しの比較リンクは、ファイル末尾に `[X.Y.Z]: .../compare/v<前版>...vX.Y.Z` の形式で定義します（最初の版はタグへのリンク）。
- v1.0.0 〜 v4.0.0 の節は、git の履歴から遡って再構成したものです。

## [Unreleased]

## [5.1.0] - 2026-12-25

破壊的変更: あり

- 完了時の到達ステータスを親子関係の種類に応じて統一しました。子 Issue が別リポジトリにしかない親 Issue（`status:sync` 等）の完了先を `Done`（`status:done`）から `Release`（`status:release`）へ変更しています。同一リポジトリ内に子 Issue を持つ `ProjectGroup` / `TaskGroup` は従来どおり `Done`、子 Issue・単体 Issue は `Release` です。 (#1379)
- 移行手順: `status:done` や `Done` 列を条件にした自動化がある場合は、上記の親 Issue について `status:release` / `Release` 列も対象にしてください。すでに `Done` のアイテムは書き換えません。 (#1379)

呼び出し側の更新: 不要

### Changed

- 親子関係の種類（同一リポジトリ内の子 Issue の有無）に応じて完了時の到達ステータスを `Done` / `Release` に統一 (#1379, #1380)
- `MetaPathMessages` の定型文言を `messages` 定数へ切り出して全 9 ロケールに対応し、`GitWorkspace` および各 Handler の検証例外・エラーコードを `core` の `AppError` / `ErrorCode` に統一 (#1385, #1386)

### Security

- `protectedGlobs` 設定に依存せず `.claude/**`・`CLAUDE.md`・`.mcp.json`（大文字小文字違い・シンボリックリンク等を含む）を実行定義として扱い、AI による push を拒否するとともに、対象ファイルにベースブランチからの差分や未追跡変更があるブランチでのツール付き Claude 実行（実装・手直し・競合解消・ツール付き監査）を事前に停止して `Wait` へ退避するガードを追加 (#1385, #1386)

## [5.0.1] - 2026-12-25

破壊的変更: なし

呼び出し側の更新: 不要

### Fixed

- 検収・監査など PR 全体を対象とするプロンプト向け `git diff` の上限を 80,000 文字へ引き上げるとともに、先頭への全変更ファイル一覧付与と優先度順（実装・設定コード → テスト → ドキュメント）の格納、および作業ツリーを含むベースブランチからの累積差分取得への統一を実装 (#1382, #1383)

## [5.0.0] - 2026-12-24

破壊的変更: あり

- エンジン本体の Reusable Workflow 全 10 本（`.github/workflows/reusable-*.yml`）を `reusable-<対象ドメイン>-<動作>.yml` 形式にリネームし、呼び出し側ワークフロー（`templates/caller-repo/**`）も `<対象ドメイン>-<動作>.yml` 形式に統一しました（子リポジトリ完了時の親リポジトリ通知 `advance-parent` の `workflow_dispatch` 先は `kanban-sync.yml` から `board-sync.yml` に変更。いずれも旧ファイル名へのフォールバックはありません）。
- 既定の設定ファイルパスを `.github/toheros.config.json`（単一パス）に一本化し、旧ファイル名（`.github/ai-loop.config.json` / `.github/toheros.json`）へのフォールバックを撤去しました。**`.github/toheros.config.json` が存在せず旧ファイル名のみが残っている場合の挙動**は次のとおりです。
  1. ローカル設定を読む通常ステージ（仕様策定・Project 分割・実装・カンバン同期・デプロイ等）は、警告・エラーを出さずエンジン既定値（`{}`）で動作し、旧ファイル内のカスタム `guardrails` / `commands` 等は**適用されません**。
  2. ベースブランチから設定を読む PR 系ステージ（`pr-review` / `pr-revise` / `release-promote` / `pr-auto-merge`）は、`.github/toheros.config.json` を取得できない旨の警告ログ（`[config] Could not load .github/toheros.config.json from base branch ...`）を出力したうえで既定値（`{}`）で継続します。
  3. 親リポジトリ連携（`repositories.parents`）での改善 Issue 起票時は、親の既定ブランチに `.github/toheros.config.json` が無いため「設定を読めない」として警告ログと Job Summary を出力し、起票をスキップして正常終了します。
- 非推奨の設定キーであったトップレベルの `locale`（統合キー `language` へ移行）およびトップレベルの `guardrails.maxChangedFiles` / `guardrails.maxChangedLines`（ゲート別の `guardrails.gate1` / `gate2` / `gate3` 配下へ移行）を廃止しました（指定されていても無視されます）。
- Issue 本文の旧 HTML コメントマーカー（`<!-- ai-pr-link-start -->`..`end` および `<!-- ai-child-pr-links-start -->`..`end`）の後方互換認識を撤去し、`<!-- toheros:pr-section:start -->`..`end` に一本化しました（進行中の Issue に旧マーカーのみがある場合は既存ブロックの置換ではなく新マーカーでのセクション追記になります）。あわせて Claude 応答 JSON の旧互換フォールバック（`depends_on` 省略時の直列チェーン化、`issue-discoverer` の `should_create` 省略時起票）を撤去しました。
- **移行手順（旧バージョンから v5.0.0 へ更新するリポジトリ）**:
  1. **設定ファイルのリネームと旧キー移行**: `.github/ai-loop.config.json` または `.github/toheros.json` を使用している場合は `git mv` で `.github/toheros.config.json` にリネームし、`locale` は `language` へ、トップレベルの `guardrails.maxChangedFiles` / `guardrails.maxChangedLines` は `guardrails.gate1`・`gate2`・`gate3` 配下の同名キーへ移してください。
  2. **呼び出し側ワークフローと `uses:` の同時更新**: 実行中のワークフロー Run や進行中の Project がないことを確認したうえで、`.github/workflows/` 配下の呼び出し側ワークフローを新ファイル名へリネームし、各ファイルの `uses:` の **Reusable Workflow ファイル名（`reusable-<対象ドメイン>-<動作>.yml`）と v5.0.0 の 40 桁コミット SHA（`# v5.0.0`）を必ず同時に更新**してデフォルトブランチへ反映してください（ファイル名変更により GitHub Actions 上は別ワークフロー扱いとなり、実行履歴や無効化状態は引き継がれません）。
  3. **OIDC 信頼ポリシーの確認**: クラウド側や Anthropic Workload Identity Federation の OIDC 信頼ポリシーで `job_workflow_ref` に個別の `reusable-*.yml` ファイル名を指定している場合（例: `reusable-implementer.yml` / `reusable-revise-pr.yml` / `reusable-approve-release.yml`）は、新ファイル名（`reusable-issue-implement.yml` / `reusable-pr-revise.yml` / `reusable-release-promote.yml` 等）へ更新してください（ワイルドカード `mamepon-developers/toheros/.github/workflows/*` 指定の場合は変更不要です）。
  4. **親子連携（`repositories.parents` / `repositories.children`）の切り替え順序**: 子リポジトリ側を本版へ更新すると親リポジトリの `board-sync.yml` に対して `workflow_dispatch` を送信し、親の `.github/toheros.config.json` を参照するため、**必ず先に親リポジトリの設定ファイル（`.github/toheros.config.json`）とワークフロー（`board-sync.yml` ほか 4 本）を更新してデフォルトブランチへ反映してから、各子リポジトリを更新**してください。

呼び出し側の更新: 必要
- 親用: `kanban-sync.yml` → `board-sync.yml`、`spec-writer.yml` → `issue-write-spec.yml`、`project-decomposer.yml` → `issue-decompose-project.yml`、`parent-project-decomposer.yml` → `issue-decompose-group.yml` へリネームし、各 `uses:` の呼び出し先を `reusable-board-sync.yml` / `reusable-issue-write-spec.yml` / `reusable-issue-decompose-project.yml` / `reusable-issue-decompose-group.yml` へ更新（`CLAUDE.md` の設定パス・`locale` 記述更新を含む） (#1373, #1377)
- 子用: `kanban-sync.yml` → `board-sync.yml`、`spec-writer.yml` → `issue-write-spec.yml`、`project-decomposer.yml` → `issue-decompose-project.yml`、`implementer.yml` → `issue-implement.yml`、`review-gate.yml` → `pr-review.yml`、`revise-pr.yml` → `pr-revise.yml`、`auto-merge-gate3.yml` → `pr-auto-merge.yml`、`approve-release.yml` → `release-promote.yml`、`deploy-and-loop.yml` → `release-deploy.yml` へリネームし、各 `uses:` の呼び出し先を対応する `reusable-<対象ドメイン>-<動作>.yml` へ更新（`pr-revise.yml` の除外パスおよび `CLAUDE.md` の更新を含む） (#1373, #1377)

### Changed

- 親用・子用の単一生成元テンプレートを `templates/caller-repo/{shared,child,parent}` に集約し、単一マニフェスト（`scripts/build-caller-templates.mjs`）からの一括生成・一致検証に移行 (#1370, #1372)
- 呼び出し側ワークフロー（`child` 9 件・`parent` 4 件・本リポジトリ 9 件）のファイル名を `<対象ドメイン>-<動作>.yml` 形式に統一し、Cross-Repo `advance-parent` の dispatch 先（`board-sync.yml`）、CI 失敗要約の除外対象（新旧両対応）、およびコストダッシュボードの非 Claude ワークフロー判定（新旧両対応）を更新 (#1373)
- Reusable Workflow 全 10 本のファイル名を `reusable-<対象ドメイン>-<動作>.yml`（`reusable-board-sync.yml` / `reusable-issue-write-spec.yml` / `reusable-issue-decompose-project.yml` / `reusable-issue-decompose-group.yml` / `reusable-issue-implement.yml` / `reusable-pr-review.yml` / `reusable-pr-revise.yml` / `reusable-pr-auto-merge.yml` / `reusable-release-promote.yml` / `reusable-release-deploy.yml`）にリネームし、スターターテンプレート・SHA 一括固定処理・除外リストを更新 (#1377)
- 既定の設定ファイルパス（`DEFAULT_CONFIG_PATH`）を `.github/toheros.config.json` の単一パスに統一し、`AiLoopConfigDto` を `ToherosConfigDto` に、内部環境変数・バンドル識別子 `AI_LOOP_*` / `__AI_LOOP_*` を `TOHEROS_*` / `__TOHEROS_*` に改称 (#1377)
- `ImplementHandler`・`RevisePrHandler`・`PromoteReleaseHandler`・`EvaluateGateHandler` の `@optional()` 具象フォールバック生成と未使用の単一ジョブ実行経路を整理し、コンストラクタ DI 注入に統一 (#1377)

### Removed

- 設定ファイルの複数候補フォールバック（`PREVIOUS_CONFIG_PATH` / `LEGACY_CONFIG_PATH` / `CONFIG_PATH_CANDIDATES` による `.github/toheros.json` および `.github/ai-loop.config.json` の探索）を削除 (#1377)
- 非推奨のトップレベル `locale` 設定キーおよびトップレベル `guardrails.maxChangedFiles` / `guardrails.maxChangedLines` フォールバックを削除 (#1377)
- 旧 HTML コメントマーカー（`<!-- ai-pr-link-start -->`..`end`、`<!-- ai-child-pr-links-start -->`..`end`）の後方互換処理を削除 (#1377)
- Claude 応答 JSON の旧形式フォールバック（`DecompositionLogic.resolveChildTaskDependencyGraph` の `depends_on` 省略時直列チェーン化、および `parseIssueDiscovererOutput` の `should_create` 省略時起票）を削除 (#1377)
- `@deprecated` な `GitHubItemStateDto`、`buildLegacyContainer`、および `CLAUDE_CLI_CACHE_PREFIX` 環境変数フォールバックを削除 (#1377)

## [4.6.1] - 2026-12-24

破壊的変更: なし

呼び出し側の更新: 不要

### Changed

- Reusable Workflow および `translate-readme.yml` で使用する `actions/create-github-app-token` を v3.4.0 から v3.5.0 に更新 (#1369)

## [4.6.0] - 2026-12-24

破壊的変更: なし

呼び出し側の更新: 不要

### Added

- 境界での生値からドメイン VO への変換・正規化を一元化する `VoNormalization` モジュールと、全レイヤー向けの型付き共通モック工場（`tests/helpers/mocks.ts`）を追加 (#1362, #1363, #1367, #1368)

### Changed

- `src/**/interfaces/**` の任意メソッド・任意関数プロパティおよび DI 依存への `?.()` オプショナル呼び出しを廃止し、実装の登録・委譲漏れを型とアーキテクチャテストで検出するよう変更 (#1362, #1363)
- 肥大化していた `PrMergeLogic` と `ProjectLogic` を領域別の 9 つの Logic クラス（`DiscoveryLogic`・`RevisionLogic`・`ReleasePromotionLogic`・`ProtectedPathLogic`・`BranchNamingLogic`・`DecompositionLogic`・`SyncLogic`・`ParentAggregationLogic`・`ParentSplitLogic`）に分割 (#1365, #1366)
- `src/logic/**` 全クラスおよび `WorkspaceFileReader` のインターフェース引数・DTO から VO と生値の混在ユニオンおよびローカル unwrap 関数を廃止し、VO 専用インターフェースに統一 (#1367, #1368)
- 解説スライドに v4.5.0 までの変更と新規スライドを反映 (7834ae7)

## [4.5.0] - 2026-12-23

破壊的変更: なし

呼び出し側の更新: 不要

### Added

- 他リポジトリの既定ブランチから設定ファイルを読む `ClientRepositoryFileApi` と、親リポジトリ側の `loop.discoveredFromChildren`（`aiLabel`・`maxOpenPerChild`・`maxOpenTotal`）設定および上限到達時の警告スキップを追加 (#1334, #1335, #1336, #1343)
- `status:sync` で新規作成する子リポジトリ Issue の本文に、親 Issue から引き継いだリスク評価表（初期 Impact / 初期 Severity / 次のアクション）とバージョン影響度（`version:*`）を全 9 ロケール対応で表示 (#1345, #1346, #1347)
- リリース候補 PR（`feature/tag-X.Y.Z`）で `package.json` と `CHANGELOG.md` の版数の整合を検査する `Check Release Version` ワークフローと、その検証テストおよびリリース手順の説明を追加 (#1351, #1352, #1353)
- 各版の呼び出し側ワークフロー差し替え要否（`呼び出し側の更新: 必要 / 不要`）を `CHANGELOG.md` に記載し、構造検証およびテンプレート差分との整合テストとリリース手順を追加 (#1357, #1358)
- Gate 2 の meta path 違反（実行定義や秘密情報を含まない保護パス変更）時に失敗終了せず、`discussion` ラベル付きの Draft PR を作成・変換して人間の判断待ち（`Wait`）に移行する処理を追加 (#1360, #1361)

### Fixed

- 子から親リポジトリへの自律起票（`deploy-and-loop`）を、親の既定ブランチ上の設定ファイルの `repositories.children` に登録済みの子リポジトリに限定し、親の `loop.discoveredFromChildren.aiLabel` に従って `AI` ラベル付与を制御するよう修正 (#1334, #1337)

## [4.4.0] - 2026-12-23

破壊的変更: なし

呼び出し側の更新: 不要

### Added

- 親リポジトリ起票時の発見元表記（`Discovered-From: <owner>/<repo>`）の仕様策定対象判定（空本文相当扱い）、権限エラー（401 / 403 / 404）識別、open な Issue 全件ページネーション取得、および全 9 ロケール文言を追加 (#1327, #1328, #1330, #1332)

### Changed

- `repositories.parents` 設定時の `deploy-and-loop` 自律探索による改善 Issue の起票先を先頭の親リポジトリへ変更し、発見元子リポジトリ単位の上限管理・重複防止・権限エラー時の警告スキップを実装 (#1327, #1329, #1331, #1332)

## [4.3.0] - 2026-12-23

破壊的変更: なし

呼び出し側の更新: 必要
- 親用: `parent-project-decomposer.yml` を追加、`project-decomposer.yml` から `status:projectgroup` の起動条件を削除 (#1318)
- 子用: なし

### Added

- 親リポジトリ専用の Project 分割ステージ（`split-parent-project`）、Reusable Workflow（`reusable-parent-project-decomposer.yml`）、および親用スターター（`parent-project-decomposer.yml`）を追加し、Claude を使わない見出し・チェックリスト構文解析による冪等な `Backlog` 子 Issue 分割と全 9 ロケール文言を実装 (#1312, #1313, #1314, #1315, #1316, #1317, #1318, #1325)

### Changed

- 親用スターターの `project-decomposer.yml` から `status:projectgroup` 起動条件を分離し、`parent-project-decomposer.yml` との二重起動を防止 (#1318, #1325)

## [4.2.0] - 2026-12-22

破壊的変更: なし

呼び出し側の更新: 必要
- 親用: `kanban-sync.yml` に `pull_request`（`opened` / `edited`）の起動と入力 `pr-number` を追加 (#1309)
- 子用: `deploy-and-loop.yml`（非既定ブランチ向け PR のマージで起動）、`approve-release.yml`（自動マージ対象と手動マージ後処理の条件）、`kanban-sync.yml`（`pull_request` の起動と入力 `pr-number`）を差し替え (#1309)

### Added

- 親グループ化（`status:taskgroup` / `status:projectgroup`）時と `status:ready` 遷移時の `base` / `tag` ブランチ自動作成 (#1309, #1310)
- 人間による手動 PR 作成・編集時（`kanban-sync`）および手動 PR マージ時（`approve-release`）の後処理・Issue 本文 `## Pull Request` 記載の対称化 (#1309, #1310)

### Changed

- 人間 Approve による Bot 自動マージ対象を `AI` ラベル付き PR に統一し、子・単体・親 Issue のマージ直後に即時クローズするよう変更 (#1309, #1310)
- 人間判断（`Wait`）の通知先・書式・ラベル制御を全ステージ共通の Issue コメント形式（`decision_items`・再開手順付き）に統一 (#1309, #1310)
- `deploy-and-loop` を非既定ブランチ向け PR マージ（統合・`tag` ブランチ）トリガーへ変更し、Haiku による起票要否判断（0 または 1 件）を導入 (#1309, #1310)

## [4.1.0] - 2026-12-22

破壊的変更: なし

呼び出し側の更新: 不要

### Added

- タグと `package.json` の版数の整合チェック、CHANGELOG の節を抽出するスクリプト（`scripts/release/`） (#1300)
- Keep a Changelog 形式の `CHANGELOG.md` と構造検証テスト (#1301, #1302, #1303)
- 既存タグへの GitHub Release 遡及作成スクリプト（既定 dry-run） (#1304)
- リリース手順・遡及手順書（`docs/release.md`） (#1305, #1306)
- タグ `v*.*.*` の push で整合検証後に GitHub Release を自動作成するワークフロー（`.github/workflows/release.yml`） (#1306)

### Changed

- `package.json` の `version` をリリースタグと整合 (#1306)
- 解説スライドに v4.0.0 までの変更を反映 (1918747)

## [4.0.0] - 2026-12-21

破壊的変更: あり

- `status:projectgroup` の分解は `status:taskgroup` と同じ扱いになり、他リポジトリへは子 Issue を起票せず同一リポジトリ内に起票します。子リポジトリへの起票には `status:sync` を使います。

呼び出し側の更新: 必要
- 親用: `project-decomposer.yml`・`spec-writer.yml` の起動条件に `status:sync` を反映 (#1286)
- 子用: `project-decomposer.yml`・`spec-writer.yml` の起動条件に `status:sync` を反映 (#1286)

### Added

- `status:sync` で影響のある子リポジトリへ 1 リポジトリ 1 Issue を冪等に発行（`reusable-project-decomposer.yml` の任意入力 `trigger-label` を追加） (#1286)
- `status:sync` のボード Status 同期と、親 Issue へのクローズ連動（ボードの `Sync` ステータスを追加） (#1287)

### Changed

- `status:projectgroup` の分解仕様を `status:taskgroup` と統一 (#1285)

## [3.3.0] - 2026-12-21

破壊的変更: なし

呼び出し側の更新: 必要
- 親用: なし
- 子用: `deploy-and-loop.yml`（`feature/tag-*` への push で起動）、`approve-release.yml`（親統合 PR も自動マージ）を差し替え (569a15b)

### Added

- 仕様策定の出力に構造化した判断項目 `decision_items` を追加 (#1279, #1280)
- 判断コメントをカテゴリ・質問・選択肢・推奨の形式で表示し、9 ロケールに対応 (3b335a8, d8b2d78)

### Changed

- `deploy-and-loop` の起動条件を `feature/tag-*` への push に変更し、親統合 PR も Approve で自動マージ (569a15b)

## [3.2.1] - 2026-12-21

破壊的変更: なし

呼び出し側の更新: 不要

### Added

- Decide ゲートの判定結果に応じてモデルと Effort を切り替えるルーティング (#1274)

### Changed

- `translate-readme` の翻訳・push 先を `feature/tag-*` ブランチに変更 (#1270)
- README に `develop` の Rulesets 構成・リリース手順・`LOG_LEVEL` を追記し、テンプレートの `riskFloors` の例を変更 (#1271, #1273)
- 親リポジトリとの連携設定を追加 (c5f7159)

### Fixed

- `check-develop-base` が PR の base 変更時にも起動し直すように修正 (#1268)

## [3.2.0] - 2026-12-20

破壊的変更: なし

呼び出し側の更新: 必要
- 親用: `kanban-sync.yml` を追加 (#1258)
- 子用: なし

### Added

- 子リポジトリからの通知で親 Issue の状態を集約更新する、親用の `kanban-sync.yml` (#1258)

### Changed

- 子 Issue 群の状態を親 Issue のステータスへ反映（1 つでも `Wait` なら `Wait` など） (#1258)

## [3.1.0] - 2026-12-19

破壊的変更: あり

- エンジンのログ出力を JSON Lines と GitHub Actions ワークフローコマンドの形式に変更しました。従来のログ文面を機械的に読んでいる場合は対応が必要です（`[claude-usage]` 行は生出力のままです）。

呼び出し側の更新: 不要

### Added

- `Logger` と環境変数 `LOG_LEVEL`（既定 `INFO`） (#1246, #1247, #1249)

### Changed

- `console.*` による出力を `Logger` に置換 (#1251, #1252, #1253)

## [3.0.1] - 2026-12-19

破壊的変更: なし

呼び出し側の更新: 不要

### Changed

- 状態遷移表で、遷移を強制する規則と図の描画用の規則を区別 (#1235)
- `develop` 宛て PR の head ブランチを `feature/tag-x.y.z` に限定 (#1237)
- 統合 PR・リリース PR のタイトル書式を統一し、大きなリリースのレビュー記録手順を追加 (#1238)

## [3.0.0] - 2026-12-19

破壊的変更: あり

- 導入先スターターを `templates/caller-repo/{parent,child}/` に再編しました。旧パスを参照している場合は更新が必要です。
- スターターの全 `.sh` スクリプトで `--role parent|child` が必須になりました。

呼び出し側の更新: 必要
- 親用: `project-decomposer.yml`・`spec-writer.yml` を追加 (#1227)
- 子用: テンプレートを `templates/caller-repo/child/` へ移動（起動条件と入力は同じ） (#1227)

### Added

- 親リポジトリ用のワークフローと設定 (#1227, #1230)
- `setup-labels.sh` / `setup-board.sh` の `--role` オプション (#1228, #1229)

### Changed

- 親用・子用スターターの導入手順と構成図を README に反映 (#1231)
- 解説スライドを更新 (1dd7534, 3fb0dde)

## [2.15.2] - 2026-12-18

破壊的変更: なし

呼び出し側の更新: 不要

### Changed

- テンプレートの既定値を見直し (#1219)

## [2.15.1] - 2026-12-18

破壊的変更: なし

呼び出し側の更新: 不要

### Changed

- 解説スライドに v2.15.0 と TaskGroup の呼称を反映 (#1217)

## [2.15.0] - 2026-12-18

破壊的変更: なし

呼び出し側の更新: 不要

### Added

- Prepare ステージで変更対象ファイルを事前にバンドルして注入 (#1214)

### Changed

- テンプレートの既定値を見直し (#1213)

## [2.14.2] - 2026-12-18

破壊的変更: なし

呼び出し側の更新: 不要

### Changed

- 解説スライドの図表レイアウトを修正 (#1209)

### Fixed

- 受け入れ条件の自動チェックが動くようにし、未達のままクローズしないように修正 (#1210)

## [2.14.1] - 2026-12-18

破壊的変更: なし

呼び出し側の更新: 不要

### Changed

- README の `TaskGroup` / `ProjectGroup` の呼称を更新 (#1207)

## [2.14.0] - 2026-12-18

破壊的変更: あり

- `status:project` ラベルとボードの設定キー `board.statuses.project` を廃止し、`projectgroup` / `taskgroup` に分けました。ラベル・カンバン・設定の更新が必要です。
- 統合 PR タイトルの既定値が `Project #...` から `TaskGroup #...` に変わりました。

呼び出し側の更新: 必要
- 共通: `project-decomposer.yml`・`spec-writer.yml` のラベル条件を `status:projectgroup` / `status:taskgroup` に変更 (#1203)

### Changed

- 親子リポジトリで呼称・ラベル・カンバンを `ProjectGroup` / `TaskGroup` に区別 (#1203)

## [2.13.0] - 2026-12-17

破壊的変更: なし

呼び出し側の更新: 必要
- 共通: `kanban-sync.yml` に `workflow_dispatch` の起動と入力を追加 (#1151)

### Added

- 親子リポジトリ階層の設定 `repositories` と、Cross-Repo の Sub-issue リンク (#1133)
- 子タスクの `target_repository` に応じた Cross-Repo 起票 (#1141)
- 別リポジトリの親を持つ Project の再分解と、子リポジトリ横断の完了ロールアップ (#1151)
- 設定 `tracker.provider` と、チケット管理先とコードリポジトリの分離 (#1163)

### Changed

- `actions/upload-artifact` / `actions/download-artifact` を更新 (#1158, #1159)

## [2.12.2] - 2026-12-16

破壊的変更: なし

呼び出し側の更新: 不要

### Added

- 解説スライドを GitHub Pages（`docs/`）に追加 (fdc9afd)

### Fixed

- `riskFloors` の `impact` / `severity` が不正な値でも警告なしに `Low` になる不具合を修正 (#1089)

## [2.12.1] - 2026-12-16

破壊的変更: なし

呼び出し側の更新: 不要

### Changed

- `cost-dashboard.sh` を TypeScript の Logic 層から生成する方式に統一 (#1083)
- README の状態遷移図とワークフロー解説表を更新 (#1084, #1087)

## [2.12.0] - 2026-12-15

破壊的変更: なし

呼び出し側の更新: 不要

### Added

- 変更パスに応じたリスク下限の設定 `guardrails.riskFloors` (#1061)
- Claude の利用量を開発単位で集計するコストダッシュボード `cost-dashboard.sh` (#1078)

## [2.11.1] - 2026-12-15

破壊的変更: なし

呼び出し側の更新: 不要

### Changed

- composite action を 4 つに再構成し、Reusable Workflow の重複と後続ジョブの `id-token` 権限を削減 (#1047)

## [2.11.0] - 2026-12-15

破壊的変更: なし

呼び出し側の更新: 不要

### Added

- エンジンの事前バンドル（esbuild）と、バンドル配布による後続ジョブの依存インストール省略 (#1037)

### Changed

- `runAgent` の利用量を実測値で `[claude-usage]` に記録 (#1037)

## [2.10.0] - 2026-12-15

破壊的変更: なし

呼び出し側の更新: 必要
- 共通: `review-gate.yml` の `opened` / `synchronize` の起動条件を変更 (#1022)

### Changed

- Handler を段階ごとに分割して 500 行以下にし、未使用の `evaluate-gate` ステージを削除 (#1026)

### Fixed

- 自動マージが進まない 4 つの原因を修正 (#1022)
- テスト失敗時の Gate 2 の競合解消と、CI 失敗ログの要約を改善 (#1023)

## [2.9.0] - 2026-12-14

破壊的変更: なし

呼び出し側の更新: 必要
- 共通: `revise-pr.yml` に `workflow_run`（CI 失敗）の起動を追加 (#1008)

### Added

- CI の失敗結果をもとに `revise-pr` が自己修正（入力 `pr-number` は任意に変更） (#1008)

## [2.8.1] - 2026-12-14

破壊的変更: なし

呼び出し側の更新: 不要

### Changed

- プロンプトの静的な部分を先頭に寄せ、Prompt Cache のヒット率を改善 (#983)
- ツールを使わない判断ステージで `CLAUDE.md` の自動読み込みを遮断 (#985)

### Fixed

- 実装・手直しプロンプトに残っていた全件テスト実行の指示を解消 (#984)

## [2.8.0] - 2026-12-14

破壊的変更: なし

呼び出し側の更新: 必要
- 共通: `auto-merge-gate3.yml` に `workflow_run`（CI 完了）の起動を追加 (#952)

### Added

- Project 子 PR を Gate 3 の自動マージ対象から除外する設定 `gate3.excludeProjectChildPr` (#943)

### Changed

- CI の完了時（`workflow_run`）にも Gate 3 を再評価 (#952)
- 判断モデルのリスク見積もりを、進行可の場合も上方向でラベルに反映 (#970)
- Handler の依存を必須化し、起動時に DI の解決を検証 (#974)

## [2.7.1] - 2026-12-14

破壊的変更: なし

呼び出し側の更新: 不要

### Changed

- プロンプトに SemVer 3 区分（patch / minor / major）の定義表と参照ルールを明文化 (#945)
- README にモデル別の役割分担と技術選択のフロー図を追加 (#930, #934)

## [2.7.0] - 2026-12-14

破壊的変更: なし

呼び出し側の更新: 不要

### Added

- 実装・手直しのワークフローに decide ステージを組み込み (#917)

### Changed

- review-gate を resolve-lock / think / apply の 3 ジョブに分離 (#923)
- 状態遷移表の到達不能な経路と、未使用の処理を整理 (#927)

### Fixed

- README の実装概要の追従漏れと、排他制御の図を修正 (#911)

## [2.6.1] - 2026-12-14

破壊的変更: なし

呼び出し側の更新: 不要

### Added

- ステージ・ルーター・ワークフロー・DI 登録の配線整合性テスト (#894)
- README に排他制御と prepare → decide → think → apply の図と説明を追加 (#881, #882)

## [2.6.0] - 2026-12-14

破壊的変更: なし

呼び出し側の更新: 不要

### Added

- 規模判定からテストディレクトリを除外する設定 `guardrails.testDirs` (#859)
- 進行可否を判断する decide 用のハンドラ・プロンプトと、`spec-decider` (#862, #869)
- 「対応済み」判定に使う Check Run（`toheros/revision`, `toheros/gate2`） (#866)

### Changed

- テストの実行を CI に寄せ、結果をレビューでフィードバックする方式に変更 (#850)
- 分割済み判定と統合 PR の存在確認を、Sub-issues と PR 検索から導出 (#865)

### Fixed

- 対応済み判定で、修正サマリーコメントの作成者が自 App であることを必須化 (#863)

## [2.5.0] - 2026-12-13

破壊的変更: なし

呼び出し側の更新: 不要

### Added

- Impact / Severity の定義基準と、基準に基づく下限 Impact を Gate 2 に適用 (#833, #836, #840)

### Changed

- 導入先スターターから Node.js / pnpm の前提を排除し、言語中立化 (#821)
- Router の入力読み込みをステージ別の Loader に分割 (#843)
- Claude 接続層の DTO と utility 型を `core/` に移設 (#839)

## [2.4.0] - 2026-12-13

破壊的変更: あり

- 設定キー `nodeVersion` を削除しました（エンジンの Node.js は固定版を使用します）。対象リポジトリの準備処理は `commands.setup` に指定します。
- `CLAUDE.md`・`.claude/**`・`prompts/**` が既定の保護パスになり、AI は変更できなくなりました。

呼び出し側の更新: 不要

### Added

- 対象リポジトリの環境準備コマンド `commands.setup` (#804)

### Changed

- 既定の保護パスに `CLAUDE.md`・`.claude/**`・`prompts/**` を追加 (#803)
- PR / Issue の参照リンクを `- Refs` / `- Closes` 形式に統一し、タイトルを併記 (#798)
- 状態遷移表とロックキーの定義を一本化し、Router の責務を分割 (#800, #794, #796, #799)

### Removed

- 設定キー `nodeVersion` (#804)

### Fixed

- `acceptance-checker` のツール制限・最大ターン数・例外時のフェイルセーフを改善 (#807)

## [2.3.0] - 2026-12-13

破壊的変更: なし

呼び出し側の更新: 不要

### Changed

- PR テンプレートに固定見出し `## Issue` / `## Pull Request` を導入 (#787)

## [2.2.2] - 2026-12-13

破壊的変更: なし

呼び出し側の更新: 必要
- 共通: `approve-release.yml`・`kanban-sync.yml`・`project-decomposer.yml`・`review-gate.yml`・`spec-writer.yml` の起動条件を変更 (#785)

### Changed

- ワークフローの起動順序・重複排除・多段連鎖を最適化 (#785)
- README の用語を統一し、`CLAUDE.md` を整理 (#762, #765)

## [2.2.1] - 2026-12-13

破壊的変更: なし

呼び出し側の更新: 不要

### Changed

- リリース PR の収録内容を、版数・親 PR・子 PR の入れ子リストで表示 (#754)

### Fixed

- 低リスクのリリースで Gate 3 が「CI が成功していません」と判定して自動マージしない不具合を修正 (#756)

## [2.2.0] - 2026-12-13

破壊的変更: なし

呼び出し側の更新: 必要
- 共通: `approve-release.yml`・`auto-merge-gate3.yml`・`implementer.yml`・`project-decomposer.yml`・`revise-pr.yml`・`spec-writer.yml` のワークフローレベル `concurrency` を削除 (#751)

### Added

- 状態遷移表の定義と、不正な遷移の検査、README の状態遷移図の自動生成 (#751)

### Changed

- prepare を読み取り専用にし、書き込み直前に状態を再読込する方式へ変更 (#751)
- 排他制御を Reusable Workflow 側の単一ロックに集約 (#751)
- 信頼判定を Permission API（write 以上と認可 Bot）に一元化 (#751)

## [2.1.0] - 2026-12-12

破壊的変更: なし

呼び出し側の更新: 不要

### Added

- `version:major` / `version:minor` / `version:patch` ラベルと、設定 `branches.tag` (#719)
- tag ブランチへのマージ後にリリース PR を自動作成 (#719)

### Changed

- 単体 Issue と親 Project 統合 PR の base を `feature/tag-<x.y.z>` に統一（4 階層のブランチ運用） (#719)
- リリース PR は Gate 3 の自動マージ対象外 (#719)

## [2.0.1] - 2026-12-12

破壊的変更: なし

呼び出し側の更新: 不要

### Changed

- 呼び出し側ワークフローのエンジン参照を v2.0.0 に更新 (#710)

## [2.0.0] - 2026-12-12

破壊的変更: あり

- Reusable Workflow の入力 `orchestrator-repo` / `orchestrator-ref` と設定キー `orchestratorRepo` を廃止しました。呼び出し側は `uses:` を 40 桁のコミット SHA で固定する形式へ更新が必要です。

呼び出し側の更新: 必要
- 共通: 全ワークフローを SHA 固定の `uses:` に変更し、`resolve-config` と入力 `orchestrator-*` を削除、`kanban-sync.yml` に `id-token: write` を追加 (#709)

### Changed

- エンジンの取得元を OIDC の情報から解決し、composite action を使う構成へ移行 (#709)
- リスクラベルを PR ではなく Issue から参照 (#704)

### Removed

- 入力 `orchestrator-repo` / `orchestrator-ref`、`resolve-config` ジョブ、設定キー `orchestratorRepo` (#709)

## [1.4.1] - 2026-12-12

破壊的変更: なし

呼び出し側の更新: 必要
- 共通: 全ワークフローの `uses:` のタグと `orchestrator-ref` を v1.4.0 に更新 (7cf378a)

### Fixed

- パッチ出力で末尾の改行と空白が失われる不具合を修正 (#698)

## [1.4.0] - 2026-12-12

破壊的変更: なし

呼び出し側の更新: 必要
- 共通: 全ワークフローの `uses:` のタグと `orchestrator-ref` を v1.3.1 に更新し、一部の `ANTHROPIC_API_KEY` の受け渡しを削除 (#614, 606f288)

### Changed

- 処理を prepare / think / apply に分け、Git 操作とパッチ検証を分離 (#614)
- 実装が途中終了や受け入れ条件未達でも、変更があれば PR を作成して `Wait` に退避 (#687)
- 人間の判断待ち（`Wait`）に移る際、Issue から `AI` ラベルを自動で削除 (#671)
- 仕様記入を人間判断ゲートの対象外に変更 (#620)
- 設定の既定値（規模上限など）を変更 (#682)
- 品質ゲート失敗の詳細表示を共通化し、保護パスによる拒否理由を明示 (#672)
- DTO を Value Object 化して `core/` に集約 (#688)

### Fixed

- 非公開運用でのエンジン取得に GitHub App トークンを使用 (#653)
- Project 分割の二重実行と未分割スキップを修正 (#629)
- README 自動翻訳のエラーを修正 (#610)

## [1.3.1] - 2026-12-11

破壊的変更: なし

呼び出し側の更新: 不要

### Changed

- 品質ゲートに問題があっても PR を作成し、問題箇所を確認できるように変更 (#584)
- DTO のプリミティブ値を Value Object 化 (#606)

## [1.3.0] - 2026-12-10

破壊的変更: あり

- 設定キー `guardrails.riskMatrix` を廃止しました。リスク表は `gate1.riskMatrix` / `gate2.riskMatrix` / `gate3.riskMatrix` に指定してください（旧キーの値は読み込まれません）。

呼び出し側の更新: 必要
- 共通: 全ワークフローの `uses:` のタグと `orchestrator-ref` を v1.2.0 に更新 (6a8ffa2)

### Added

- `Wait` に退避した原因カテゴリの簡易理由を出力 (#564)
- 親 Issue の本文から統合 PR へのリンクを追加 (#559)

### Changed

- Gate 1 / 2 / 3 の設定項目を統一 (#556)
- Node.js を 26.15.0 に更新 (#563)

### Removed

- 設定キー `guardrails.riskMatrix` (#558)

### Fixed

- 英語版 README の日本語版リンクの説明文を修正 (#562)

## [1.2.0] - 2026-12-10

破壊的変更: なし

呼び出し側の更新: 必要
- 共通: `auto-merge-gate3.yml` を追加 (#550)

### Added

- 条件を満たす PR を自動で Squash Merge する Gate 3 と、設定 `guardrails.gate3` (#550, #542)

## [1.1.0] - 2026-12-10

破壊的変更: なし

呼び出し側の更新: 必要
- 共通: 全ワークフローに `resolve-config` ジョブを追加し、`uses:` と `orchestrator-ref` を v1.1.0 に変更、`kanban-sync.yml` に `permissions` を追加 (#533, 3900256)

設定ファイル名は `.github/toheros.json` が既定になりましたが、旧名（`toheros.config.json` / `ai-loop.config.json`）も読み込まれます。

### Added

- `README.md` の更新を `README.en.md` へ自動翻訳するワークフロー (#517, #503, #504)

### Changed

- 設定ファイルの既定パスを変更 (#535)
- 関門②の失敗理由を詳しく表示 (#541)
- GitHub Actions の依存アクションを更新 (#524, #525, #526, #527, #528)

### Fixed

- README 翻訳ワークフローの不具合を修正 (#540)

### Security

- 保護パスの迂回対策、未信頼の作成者の本文除外、アクションの SHA 固定 (#522)
- 設定ファイルを常に保護対象化し、リポジトリのコード実行環境から API キーを除去 (#531, #532)
- スターターの `kanban-sync` に最小権限を宣言 (#533)

## [1.0.0] - 2026-12-09

破壊的変更: なし

呼び出し側の更新: 不要

最初のタグ付きリリースです。以下は主な内容です。

### Added

- Claude Code による自律開発ループの Reusable Workflow 群 (41b7199)
- 9 ロケール対応の多言語化（`language` 設定） (#353, #354, #356, #357, #358, #359, #360, #361)
- 外部チケットキーに対応する `issueKeyPrefix` 設定 (#427)
- ステージ別のモデル指定と、1 ジョブあたりの課金上限（`maxBudgetUsd`） (#407, #399)
- Claude のコスト・トークン消費量のログ出力 (#404)
- 親 Project のクリティカルパス表示 (#363)

### Fixed

- テストファイルの非テスト名へのリネームと、保護パスからのリネームを違反として検知 (#336, #296)
- `kanban-sync` の排他制御の修正 (#431)

### Security

- 未信頼の入力・シークレット露出・ガードレール迂回への対策 (#434)
- トークンの権限限定、デプロイ用シークレットの保護、エンジン参照の固定 (#435)

[Unreleased]: https://github.com/mamepon-developers/toheros/compare/v5.1.0...HEAD
[5.1.0]: https://github.com/mamepon-developers/toheros/compare/v5.0.1...v5.1.0
[5.0.1]: https://github.com/mamepon-developers/toheros/compare/v5.0.0...v5.0.1
[5.0.0]: https://github.com/mamepon-developers/toheros/compare/v4.6.1...v5.0.0
[4.6.1]: https://github.com/mamepon-developers/toheros/compare/v4.6.0...v4.6.1
[4.6.0]: https://github.com/mamepon-developers/toheros/compare/v4.5.0...v4.6.0
[4.5.0]: https://github.com/mamepon-developers/toheros/compare/v4.4.0...v4.5.0
[4.4.0]: https://github.com/mamepon-developers/toheros/compare/v4.3.0...v4.4.0
[4.3.0]: https://github.com/mamepon-developers/toheros/compare/v4.2.0...v4.3.0
[4.2.0]: https://github.com/mamepon-developers/toheros/compare/v4.1.0...v4.2.0
[4.1.0]: https://github.com/mamepon-developers/toheros/compare/v4.0.0...v4.1.0
[4.0.0]: https://github.com/mamepon-developers/toheros/compare/v3.3.0...v4.0.0
[3.3.0]: https://github.com/mamepon-developers/toheros/compare/v3.2.1...v3.3.0
[3.2.1]: https://github.com/mamepon-developers/toheros/compare/v3.2.0...v3.2.1
[3.2.0]: https://github.com/mamepon-developers/toheros/compare/v3.1.0...v3.2.0
[3.1.0]: https://github.com/mamepon-developers/toheros/compare/v3.0.1...v3.1.0
[3.0.1]: https://github.com/mamepon-developers/toheros/compare/v3.0.0...v3.0.1
[3.0.0]: https://github.com/mamepon-developers/toheros/compare/v2.15.2...v3.0.0
[2.15.2]: https://github.com/mamepon-developers/toheros/compare/v2.15.1...v2.15.2
[2.15.1]: https://github.com/mamepon-developers/toheros/compare/v2.15.0...v2.15.1
[2.15.0]: https://github.com/mamepon-developers/toheros/compare/v2.14.2...v2.15.0
[2.14.2]: https://github.com/mamepon-developers/toheros/compare/v2.14.1...v2.14.2
[2.14.1]: https://github.com/mamepon-developers/toheros/compare/v2.14.0...v2.14.1
[2.14.0]: https://github.com/mamepon-developers/toheros/compare/v2.13.0...v2.14.0
[2.13.0]: https://github.com/mamepon-developers/toheros/compare/v2.12.2...v2.13.0
[2.12.2]: https://github.com/mamepon-developers/toheros/compare/v2.12.1...v2.12.2
[2.12.1]: https://github.com/mamepon-developers/toheros/compare/v2.12.0...v2.12.1
[2.12.0]: https://github.com/mamepon-developers/toheros/compare/v2.11.1...v2.12.0
[2.11.1]: https://github.com/mamepon-developers/toheros/compare/v2.11.0...v2.11.1
[2.11.0]: https://github.com/mamepon-developers/toheros/compare/v2.10.0...v2.11.0
[2.10.0]: https://github.com/mamepon-developers/toheros/compare/v2.9.0...v2.10.0
[2.9.0]: https://github.com/mamepon-developers/toheros/compare/v2.8.1...v2.9.0
[2.8.1]: https://github.com/mamepon-developers/toheros/compare/v2.8.0...v2.8.1
[2.8.0]: https://github.com/mamepon-developers/toheros/compare/v2.7.1...v2.8.0
[2.7.1]: https://github.com/mamepon-developers/toheros/compare/v2.7.0...v2.7.1
[2.7.0]: https://github.com/mamepon-developers/toheros/compare/v2.6.1...v2.7.0
[2.6.1]: https://github.com/mamepon-developers/toheros/compare/v2.6.0...v2.6.1
[2.6.0]: https://github.com/mamepon-developers/toheros/compare/v2.5.0...v2.6.0
[2.5.0]: https://github.com/mamepon-developers/toheros/compare/v2.4.0...v2.5.0
[2.4.0]: https://github.com/mamepon-developers/toheros/compare/v2.3.0...v2.4.0
[2.3.0]: https://github.com/mamepon-developers/toheros/compare/v2.2.2...v2.3.0
[2.2.2]: https://github.com/mamepon-developers/toheros/compare/v2.2.1...v2.2.2
[2.2.1]: https://github.com/mamepon-developers/toheros/compare/v2.2.0...v2.2.1
[2.2.0]: https://github.com/mamepon-developers/toheros/compare/v2.1.0...v2.2.0
[2.1.0]: https://github.com/mamepon-developers/toheros/compare/v2.0.1...v2.1.0
[2.0.1]: https://github.com/mamepon-developers/toheros/compare/v2.0.0...v2.0.1
[2.0.0]: https://github.com/mamepon-developers/toheros/compare/v1.4.1...v2.0.0
[1.4.1]: https://github.com/mamepon-developers/toheros/compare/v1.4.0...v1.4.1
[1.4.0]: https://github.com/mamepon-developers/toheros/compare/v1.3.1...v1.4.0
[1.3.1]: https://github.com/mamepon-developers/toheros/compare/v1.3.0...v1.3.1
[1.3.0]: https://github.com/mamepon-developers/toheros/compare/v1.2.0...v1.3.0
[1.2.0]: https://github.com/mamepon-developers/toheros/compare/v1.1.0...v1.2.0
[1.1.0]: https://github.com/mamepon-developers/toheros/compare/v1.0.0...v1.1.0
[1.0.0]: https://github.com/mamepon-developers/toheros/releases/tag/v1.0.0
