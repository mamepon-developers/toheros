## Issue
Closes #{{ISSUE_NUMBER}}

## 개요
상위 Project "{{ISSUE_TITLE}}"의 통합 브랜치 `{{HEAD_BRANCH}}`를 기본 브랜치 `{{BASE_BRANCH}}`로 병합하는 통합 Pull Request입니다.

{{PROJECT_OVERVIEW}}

## 변경 내용
`{{HEAD_BRANCH}}`에 통합된 하위 Issue:

{{SUB_ISSUE_LIST}}

## 사람의 리뷰 및 병합
이 PR은 **AI 리뷰 게이트 (Gate 2) 및 자동 병합(`auto-release:eligible`) 대상에서 제외됩니다**. 각 하위 Issue의 diff는 개별 PR에서 이미 감사되었으므로, 상위 Project(#{{ISSUE_NUMBER}})의 목표에 비추어 통합 diff를 검토한 후 **Approve하고 수동으로 병합**해 주세요. 이 PR을 병합하면 상위 Project(#{{ISSUE_NUMBER}})가 닫힙니다.
