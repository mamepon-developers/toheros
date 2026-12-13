## Issue
Closes #{{ISSUE_NUMBER}}

## 摘要
此整合 Pull Request 會將上層 Project「{{ISSUE_TITLE}}」的整合分支 `{{HEAD_BRANCH}}` 合併至預設分支 `{{BASE_BRANCH}}`。

{{PROJECT_OVERVIEW}}

## 變更內容
已整合至 `{{HEAD_BRANCH}}` 的子 Issue：

{{SUB_ISSUE_LIST}}

## 人工審查與合併
此 PR **不適用 AI 審查關卡（Gate 2）與自動合併（`auto-release:eligible`）**。各子 Issue 的差異已在個別 PR 中完成稽核；請對照上層 Project（#{{ISSUE_NUMBER}}）的目標審查整體差異，並 **Approve 後手動合併**。合併此 PR 後，上層 Project（#{{ISSUE_NUMBER}}）將會關閉。
