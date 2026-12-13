## Issue
Refs #{{ISSUE_NUMBER}}{{BASE_BRANCH_NOTE}}

## 概要
Claude Code により AI 担当領域タスクとして自動実装された Pull Request です。

## レビュー＆自動リリースフロー（`InReview` → `Release`）
1. 後続の **AI Review Gate（関門②）** が実差分（保護パス・変更ファイル数・変更行数・既存テスト削除・仕様整合性）を再評価し、監査結果を関連 Issue（#{{ISSUE_NUMBER}}）へ記載のうえ本 PR に `auto-release:eligible` を付与します（判断が必要な逸脱がある場合は `Wait` へ移動します）。
2. 関連 Issue（#{{ISSUE_NUMBER}}）の受け入れ条件チェック状況および関門②監査結果と本 PR の差分を確認して **Approve** すると、`auto-release:eligible` の場合は自動で Squash Merge され、デプロイ＆疎通検証通過後に **`Release`** で完了クローズされます（親 `Project` Issue がある場合、すべての子 Issue が `Release` に到達すると統合 PR が作成され、統合 PR のマージ後に親 `Project` が **`Done`** へ移動します）。
