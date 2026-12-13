---
name: "📋 任务规格（手动编写规格）"
about: "创建包含概述、目标文件、验收标准清单和测试计划的 Issue（如需让 AI 仅根据标题进行调查，请选择 Blank issue）"
title: ""
labels: []
assignees: []
---

<!-- ai-spec-generated -->
| 初始 Impact | 初始 Severity | 下一步操作（人工） |
| :---: | :---: | :--- |
| **Low** | **Low** | 请确认并编辑规格；如需由 AI 自主实现，请同时添加 **`AI`** 和 **`status:ready`** 标签（如由人工实现，则无需添加 `AI` 标签） |

## 1. 概述
<!-- 请描述当前行为、问题以及此 Issue 的目标 -->


## 2. 事前调查结果与候选变更文件
### 相关代码与备注
- `path/to/target.ts`
  - 当前行为 / 注意事项：

### 候选变更文件
- `path/to/file.ts`（计划变更内容概要）

## 3. 实现规格与验收标准 (Acceptance Criteria)
<!-- 在 InProgress -> InReview 转换时，AI 会根据差异和质量门禁结果逐项核对，并勾选已满足的项目 -->
- [ ] **用例 A / 需求 1**
  - 输入 / 条件：
  - 预期行为：
- [ ] **用例 B / 需求 2**
  - 输入 / 条件：
  - 预期行为：
- [ ] 不修改或删除现有测试用例。
- [ ] `pnpm lint` / `pnpm typecheck` / `pnpm build` / `pnpm test` 均无错误通过。

## 4. 测试计划
- 列出要运行的测试命令和验证要点。

## 5. AI 初始风险评估依据
- 预计变更文件数和行数（在 25 个文件 / 500 行的上限内）：
- 确认未触及受保护路径（`protectedGlobs`）：
- `Impact` / `Severity` 的判断依据：
