# CLAUDE.md — AI Loop Engineering Guidelines

このドキュメントは、Claude Code が本リポジトリで自律調査・自動実装・差分監査を行う際のプロジェクト規約を定義します。

## 1. 必須品質ゲートコマンド
<!-- 対象リポジトリの言語・ランタイム（Go / Python / Rust / Java / Ruby / Node.js 等）に合わせ、`.github/toheros.config.json` の `commands`（`setup` / `install` / `lint` / `typecheck` / `build` / `test`）を設定し、必要に応じて以下の項目も実際のコマンド名に書き換えてください -->
コード変更後は必ずルートディレクトリで `.github/toheros.config.json` の `commands` に定義された品質ゲートコマンドを上から順に実行し、すべてエラーゼロで通過させてください（空文字 `""` のステップはスキップ）。

- `commands.lint`: 静的解析・フォーマットチェック
- `commands.typecheck`: 型チェック（未設定 `""` 時はスキップ）
- `commands.build`: ビルド検証（未設定 `""` 時はスキップ）
- `commands.test`: 単体テスト実行

## 2. アーキテクチャ・コーディング規約
<!-- プロダクト固有のディレクトリ構成・フレームワーク・設計規約に合わせて編集してください -->
- 既存のディレクトリ構造・命名規則・モジュール境界に従い、不要な依存パッケージの追加は行わないこと。
- 仕様書（Issue 本文）に記載されたスコープ外のファイルのリファクタリングや無関係なフォーマット変更を含めないこと。
- 機能追加・バグ修正を行う際は、対応する単体テストを追加または更新すること。

## 3. 自動実装のリスク判定と保護領域（変更禁止パス）
<!-- 導入先で使用する言語のマニフェスト・ロックファイル（例: go.mod / go.sum、pyproject.toml / uv.lock、Cargo.toml / Cargo.lock 等）も `.github/toheros.config.json` の `guardrails.protectedGlobs` に追加してください -->
- AI 自動実装の対象は **`AI` ラベルが付与され、かつ `(Impact, Severity)` が `.github/toheros.config.json` の `guardrails.gate1.riskMatrix` で許可されたタスク（スターター設定: `Low×Low` / `Low×Medium` / `Medium×Low` / `Medium×Medium`、Gate 2 は `Low×Low` / `Low×Medium` / `Medium×Low`）のみ** です。
- `.github/toheros.config.json` の `guardrails.protectedGlobs` に指定された保護領域（CI/CD ワークフロー、`CLAUDE.md`・`.claude/**`・`prompts/**`、Dockerfile、DB マイグレーション、認証・認可基盤、パッケージ定義・ロックファイル等）は **絶対に変更しないでください**。
- 既存のテストファイルや既存テストケース（`it()` / `test()`）を削除しないでください（新規テストケースの追加は推奨）。

## 4. ブランチ運用（Project 統合ブランチ）
- **4 階層ブランチ運用**: `develop` ← `feature/tag-<x.y.z>`（`branches.tag`、`{{VERSION}}` が SemVer に置き換わります） ← `feature/base-issue-<親Issue番号>`（`branches.projectBase`） ← `feature/issue-<子Issue番号>`（`branches.childIssue`）の順にマージされます。`develop` へ直接マージしないでください。
- **SemVer 3 区分（`version:*` ラベル）**: Issue ごとに次の 3 区分から 1 つ付与します（判断に迷う場合・省略時は `version:minor`）。
  - `version:patch`（`x.y.(z+1)`）: 後方互換のある非破壊的変更（バグ修正、内部リファクタリング、ドキュメント・テスト・文言のみの変更）
  - `version:minor`（`x.(y+1).0`・既定値）: 後方互換のある機能追加 / サービス内部の非互換変更（新機能・公開仕様の後方互換な追加、外部に影響しない内部構造や内部 IF / DTO のシグネチャ変更）
  - `version:major`（`(x+1).0.0`）: サービス外部での破壊的変更（公開 API や外部契約の削除・非互換変更、利用者の設定キーや出力形式の削除・意味変更）
- **tag ブランチの再利用・繰り上げ**: 次バージョンは最新リリースタグに、未リリースの対象 Issue の最大区分を適用して算出します。同じバージョンの tag ブランチが既にあれば再利用し、より大きな区分（patch → minor → major）の Issue が加わった場合は新しいバージョンへ繰り上げます。
- **リリース手順**: tag ブランチ → `develop` のリリース PR は **人間が内容を確認してマージするかを判断します**（AI は自動マージしません）。
- ブランチ名は `.github/toheros.config.json` の `branches.*` 設定に従います（`{{ISSUE_NUMBER}}` が Issue 番号に置き換わります）。既定値は `branches.issue` / `branches.childIssue` が `ai/issue-{{ISSUE_NUMBER}}`、`branches.projectBase` が `ai/project-{{ISSUE_NUMBER}}` です。
- 単体 Issue の実装ブランチは `branches.issue` の名前（既定: `ai/issue-<番号>`）とし、PR はベースブランチ向けに作成されます。
- 親 Issue（`Project`）を子 Issue に分割すると、`branches.projectBase` の名前（既定: `ai/project-<親Issue番号>`）で統合ブランチが作成されます。子 Issue のブランチ（`branches.childIssue`、既定: `ai/issue-<番号>`）の PR はこの統合ブランチ向けに作成され、子 Issue の変更は統合ブランチ上に順に積み上がります。
- 子 Issue の PR は、統合ブランチ上の先行する子 Issue の変更を前提にしてよいですが、各 PR 単体で品質ゲートを通過させ、統合ブランチを常に動作可能な状態に保ってください。
- `branches.projectBase` で作られた統合ブランチを直接編集・リベース・強制 Push しないでください。
- すべての子 Issue が `Release` になると統合 PR（統合ブランチ → ベースブランチ）が作成されます。**統合 PR は人間がレビューしてマージします**（マージされた時点で親 Issue が `Done` になります）。

## 5. 言語・ロケール設定（i18n）
- Claude の出力言語（仕様書・PR 説明・監査コメントなどの自然文応答）と、エンジンの定型コメントおよび Issue / PR 内蔵テンプレートの表示言語は、`.github/toheros.config.json` の統合キー `language`（既定: `"ja"`）で決まります。`language` には 9 ロケール（`ja` / `en` / `zh-CN` / `zh-TW` / `es` / `fr` / `de` / `ko` / `pt`）の正規値または別名（`Japanese` / `日本語` / `en-US` / `Traditional Chinese` など）を指定でき、Claude には自然言語名（例: `ja` → `Japanese`）が渡されます。それ以外の自由記述の言語名（例: `Italian`）はそのまま Claude の出力言語になり、表示言語は英語（`en`）になります。旧キー `locale` は非推奨の互換キーで、有効な値なら表示言語として優先されます。
- 新しく追加するコードコメントやテスト名はリポジトリの既存の慣習または `language` 設定に合わせ、既存コードの識別子・コメント・型名・ファイルパスの言語はスコープ外で勝手に変更しないでください。

## 6. 設定ファイルとプライベート運用
- 設定ファイルは `.github/toheros.config.json` です。旧名 `.github/toheros.config.json` も後方互換のフォールバックとして読み込まれますが、新規導入では `toheros.config.json` を使用してください。
- エンジンのバージョン固定は、各ワークフローの `uses: ...@<40桁SHA> # vX.Y.Z` の 1 箇所のみで行います。Renovate（`github-actions` マネージャー）または Dependabot（`package-ecosystem: "github-actions"`）で SHA とタグコメントを自動更新し、更新 PR は人間がレビューしてからマージしてください。
- エンジンを private fork で運用する場合、`uses:` は `${{ }}` で変数化できないため、導入先ごとに `.github/workflows/*.yml` の `uses:` のリポジトリパスのみを fork に書き換え、private 側の Actions アクセス許可（Settings → Actions → General → Access）も設定してください。
- reusable workflow の Prepare ジョブは専用 audience `toheros-engine-ref` の OIDC で呼び出し元エンジンの SHA を検証します。この audience は Prepare 専用で、他の OIDC とは分離されています。
