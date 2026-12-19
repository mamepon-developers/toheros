---
name: "📋 Task Specification (Manual Spec)"
about: "Create an Issue with overview, target files, acceptance criteria checklist, and test plan (choose Blank issue to let AI investigate from title only)"
title: ""
labels: []
assignees: []
---

<!-- ai-spec-generated -->
| Initial Impact | Initial Severity | Next Action (Human) |
| :---: | :---: | :--- |
| **Low** | **Low** | Review and edit the specification, then add both **`AI`** and **`status:ready`** labels for autonomous AI implementation (omit `AI` if a human will implement it) |

## 1. Overview
<!-- Describe current behavior, problem statement, and goal of this Issue -->


## 2. Investigation & Candidate Files
### Related Code & Notes
- `path/to/target.ts`
  - Current behavior / caveats:

### Candidate Files to Change
- `path/to/file.ts` (summary of planned changes)

## 3. Acceptance Criteria
<!-- During InProgress -> InReview transition, AI verifies each item against the diff and quality gate results and checks off satisfied items -->
- [ ] **Case A / Requirement 1**
  - Input / condition:
  - Expected behavior:
- [ ] **Case B / Requirement 2**
  - Input / condition:
  - Expected behavior:
- [ ] Do not modify or delete existing test cases.
- [ ] All quality gates defined in `commands` (`lint` / `typecheck` / `build` / `test`) pass without errors.

## 4. Test Plan
- List test commands to run and verification points.

## 5. Initial Risk Rationale
- Estimated changed files and lines (within limits of 25 files / 500 lines):
- Confirmation that protected paths (`protectedGlobs`) are untouched:
- Rationale for `Impact` / `Severity`:
