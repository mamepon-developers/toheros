## Issue
Closes #{{ISSUE_NUMBER}}

## 摘要
此集成 Pull Request 将父 Project「{{ISSUE_TITLE}}」的集成分支 `{{HEAD_BRANCH}}` 合并到默认分支 `{{BASE_BRANCH}}`。

{{PROJECT_OVERVIEW}}

## 变更内容
已集成到 `{{HEAD_BRANCH}}` 的子 Issue：

{{SUB_ISSUE_LIST}}

## 人工审查与合并
此 PR **不在 AI 审查门禁（Gate 2）和自动合并（`auto-release:eligible`）的范围内**。各子 Issue 的差异已在各自的 PR 中完成审计；请对照父 Project（#{{ISSUE_NUMBER}}）的目标审查整体差异，**Approve 后手动合并**。合并此 PR 将关闭父 Project（#{{ISSUE_NUMBER}}）。
