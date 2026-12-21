## Issue
- {{ISSUE_REFERENCE}}

## 概要
親 Project「{{ISSUE_TITLE}}」の統合ブランチ `{{HEAD_BRANCH}}` を既定ブランチ `{{BASE_BRANCH}}` へ取り込む統合 Pull Request です。

{{PROJECT_OVERVIEW}}

## 変更内容
統合ブランチ `{{HEAD_BRANCH}}` に取り込まれた子 Issue:

{{SUB_ISSUE_LIST}}

## レビュー（人間によるレビュー・Approve）
本 PR は **AI Review Gate（関門②）および Gate 3 自動マージ（`auto-release:eligible`）の対象外** です。各子 Issue の差分は個別 PR で監査済みのため、統合後の全体差分と親 Project（#{{ISSUE_NUMBER}}）の目的との整合を人間が確認し、**Approve** してください。Approve されると Bot が自動マージし、スモーク検証通過後に親 Project（#{{ISSUE_NUMBER}}）がクローズされます。
