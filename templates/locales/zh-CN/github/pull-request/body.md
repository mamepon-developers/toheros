## Issue
Refs #{{ISSUE_NUMBER}}{{BASE_BRANCH_NOTE}}

## 摘要
此 Pull Request 是由 Claude Code 作为 AI 可处理任务自动实现的。

## 审查与自动发布流程（`InReview` → `Release`）
1. **AI 审查门禁（Gate 2）** 会重新评估实际差异（受保护路径、变更文件数/行数上限、测试删除检查以及规格一致性），将审计报告发布到关联 Issue（#{{ISSUE_NUMBER}}），并为此 PR 添加 `auto-release:eligible`（如需人工判断，则将任务移至 `Wait`）。
2. 请结合此 PR 的差异，确认关联 Issue（#{{ISSUE_NUMBER}}）上的验收标准清单和 Gate 2 审计报告。**Approve** 后，带有 `auto-release:eligible` 的 PR 会被自动 squash 合并，并在部署与冒烟验证通过后以 **`Release`** 状态关闭（若属于父 `Project` Issue，则在所有子 Issue 到达 `Release` 后创建集成 PR，该集成 PR 合并后父 `Project` 将移至 **`Done`**）。
