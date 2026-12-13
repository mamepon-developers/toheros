## Issue
Refs #{{ISSUE_NUMBER}}{{BASE_BRANCH_NOTE}}

## 摘要
此 Pull Request 為 AI 可處理的任務，由 Claude Code 自動實作。

## 審查與自動發布流程（`InReview` → `Release`）
1. **AI 審查關卡（Gate 2）** 會重新評估實際差異（受保護路徑、變更檔案數／行數上限、測試刪除檢查與規格一致性），將稽核報告發佈至關聯的 Issue（#{{ISSUE_NUMBER}}），並為此 PR 附加 `auto-release:eligible`（若需要人工判斷，則將任務移至 `Wait`）。
2. 請一併確認關聯 Issue（#{{ISSUE_NUMBER}}）上的驗收條件清單、Gate 2 稽核報告與此 PR 的差異。**Approve** 後，附有 `auto-release:eligible` 的 PR 會自動 squash 合併，並在部署與冒煙驗證通過後以 **`Release`** 關閉（若屬於上層 `Project` Issue，則在所有子 Issue 進入 `Release` 時開啟整合 PR，並於該整合 PR 合併後將上層 `Project` 移至 **`Done`**）。
