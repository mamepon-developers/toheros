## Issue
Refs #{{ISSUE_NUMBER}}{{BASE_BRANCH_NOTE}}

## Summary
This Pull Request was automatically implemented by Claude Code as an AI-eligible task.

## Review & Auto-Release Flow (`InReview` → `Release`)
1. **AI Review Gate (Gate 2)** re-evaluates the actual diff (protected paths, changed file/line limits, test deletion check, and specification alignment), posts the audit report to the linked Issue (#{{ISSUE_NUMBER}}), and adds `auto-release:eligible` to this PR (or moves the task to `Wait` if human judgment is required).
2. Review the acceptance criteria checklist and Gate 2 audit report on the linked Issue (#{{ISSUE_NUMBER}}) along with this PR diff. Once **Approved**, an `auto-release:eligible` PR is automatically squash-merged and closed as **`Release`** after deployment and smoke verification pass (when part of a parent `Project` Issue, an integration PR is opened once all sub-issues reach `Release`, and the parent `Project` moves to **`Done`** when that integration PR is merged).
