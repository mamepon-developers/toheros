# Changelog

このプロジェクトの主な変更点を記録します。形式は [Keep a Changelog 1.1.0](https://keepachangelog.com/ja/1.1.0/) に、版数は [Semantic Versioning](https://semver.org/lang/ja/) に基づきます。

- 各版の「破壊的変更」は、利用者の設定キー・出力形式の削除や意味変更、公開契約（Reusable Workflow の入力など）の非互換変更があるかを示します。
- 版数見出しの比較リンクは、ファイル末尾に `[X.Y.Z]: .../compare/v<前版>...vX.Y.Z` の形式で定義します（最初の版はタグへのリンク）。
- v1.0.0 〜 v2.8.1 の節は、git の履歴から遡って再構成したものです。

## [Unreleased]

## [2.8.1] - 2026-12-14

破壊的変更: なし

### Changed

- プロンプトの静的な部分を先頭に寄せ、Prompt Cache のヒット率を改善 (#983)
- ツールを使わない判断ステージで `CLAUDE.md` の自動読み込みを遮断 (#985)

### Fixed

- 実装・手直しプロンプトに残っていた全件テスト実行の指示を解消 (#984)

## [2.8.0] - 2026-12-14

破壊的変更: なし

### Added

- Project 子 PR を Gate 3 の自動マージ対象から除外する設定 `gate3.excludeProjectChildPr` (#943)

### Changed

- CI の完了時（`workflow_run`）にも Gate 3 を再評価 (#952)
- 判断モデルのリスク見積もりを、進行可の場合も上方向でラベルに反映 (#970)
- Handler の依存を必須化し、起動時に DI の解決を検証 (#974)

## [2.7.1] - 2026-12-14

破壊的変更: なし

### Changed

- プロンプトに SemVer 3 区分（patch / minor / major）の定義表と参照ルールを明文化 (#945)
- README にモデル別の役割分担と技術選択のフロー図を追加 (#930, #934)

## [2.7.0] - 2026-12-14

破壊的変更: なし

### Added

- 実装・手直しのワークフローに decide ステージを組み込み (#917)

### Changed

- review-gate を resolve-lock / think / apply の 3 ジョブに分離 (#923)
- 状態遷移表の到達不能な経路と、未使用の処理を整理 (#927)

### Fixed

- README の実装概要の追従漏れと、排他制御の図を修正 (#911)

## [2.6.1] - 2026-12-14

破壊的変更: なし

### Added

- ステージ・ルーター・ワークフロー・DI 登録の配線整合性テスト (#894)
- README に排他制御と prepare → decide → think → apply の図と説明を追加 (#881, #882)

## [2.6.0] - 2026-12-14

破壊的変更: なし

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

### Changed

- PR テンプレートに固定見出し `## Issue` / `## Pull Request` を導入 (#787)

## [2.2.2] - 2026-12-13

破壊的変更: なし

### Changed

- ワークフローの起動順序・重複排除・多段連鎖を最適化 (#785)
- README の用語を統一し、`CLAUDE.md` を整理 (#762, #765)

## [2.2.1] - 2026-12-13

破壊的変更: なし

### Changed

- リリース PR の収録内容を、版数・親 PR・子 PR の入れ子リストで表示 (#754)

### Fixed

- 低リスクのリリースで Gate 3 が「CI が成功していません」と判定して自動マージしない不具合を修正 (#756)

## [2.2.0] - 2026-12-13

破壊的変更: なし

### Added

- 状態遷移表の定義と、不正な遷移の検査、README の状態遷移図の自動生成 (#751)

### Changed

- prepare を読み取り専用にし、書き込み直前に状態を再読込する方式へ変更 (#751)
- 排他制御を Reusable Workflow 側の単一ロックに集約 (#751)
- 信頼判定を Permission API（write 以上と認可 Bot）に一元化 (#751)

## [2.1.0] - 2026-12-12

破壊的変更: なし

### Added

- `version:major` / `version:minor` / `version:patch` ラベルと、設定 `branches.tag` (#719)
- tag ブランチへのマージ後にリリース PR を自動作成 (#719)

### Changed

- 単体 Issue と親 Project 統合 PR の base を `feature/tag-<x.y.z>` に統一（4 階層のブランチ運用） (#719)
- リリース PR は Gate 3 の自動マージ対象外 (#719)

## [2.0.1] - 2026-12-12

破壊的変更: なし

### Changed

- 呼び出し側ワークフローのエンジン参照を v2.0.0 に更新 (#710)

## [2.0.0] - 2026-12-12

破壊的変更: あり

- Reusable Workflow の入力 `orchestrator-repo` / `orchestrator-ref` と設定キー `orchestratorRepo` を廃止しました。呼び出し側は `uses:` を 40 桁のコミット SHA で固定する形式へ更新が必要です。

### Changed

- エンジンの取得元を OIDC の情報から解決し、composite action を使う構成へ移行 (#709)
- リスクラベルを PR ではなく Issue から参照 (#704)

### Removed

- 入力 `orchestrator-repo` / `orchestrator-ref`、`resolve-config` ジョブ、設定キー `orchestratorRepo` (#709)

## [1.4.1] - 2026-12-12

破壊的変更: なし

### Fixed

- パッチ出力で末尾の改行と空白が失われる不具合を修正 (#698)

## [1.4.0] - 2026-12-12

破壊的変更: なし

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

### Changed

- 品質ゲートに問題があっても PR を作成し、問題箇所を確認できるように変更 (#584)
- DTO のプリミティブ値を Value Object 化 (#606)

## [1.3.0] - 2026-12-10

破壊的変更: あり

- 設定キー `guardrails.riskMatrix` を廃止しました。リスク表は `gate1.riskMatrix` / `gate2.riskMatrix` / `gate3.riskMatrix` に指定してください（旧キーの値は読み込まれません）。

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

### Added

- 条件を満たす PR を自動で Squash Merge する Gate 3 と、設定 `guardrails.gate3` (#550, #542)

## [1.1.0] - 2026-12-10

破壊的変更: なし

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

[Unreleased]: https://github.com/mamepon-developers/toheros/compare/v4.0.0...HEAD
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
