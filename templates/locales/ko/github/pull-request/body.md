## Issue
Refs #{{ISSUE_NUMBER}}{{BASE_BRANCH_NOTE}}

## 개요
이 Pull Request는 AI 대상 작업으로서 Claude Code가 자동으로 구현했습니다.

## 리뷰 및 자동 릴리스 흐름 (`InReview` → `Release`)
1. **AI 리뷰 게이트 (Gate 2)** 가 실제 diff(보호 경로, 변경 파일 수·행 수 상한, 테스트 삭제 검사, 사양 정합성)를 재평가하고, 감사 보고서를 연결된 Issue(#{{ISSUE_NUMBER}})에 게시한 뒤 이 PR에 `auto-release:eligible`을 부착합니다 (사람의 판단이 필요한 경우 작업을 `Wait`로 이동합니다).
2. 연결된 Issue(#{{ISSUE_NUMBER}})의 수용 기준 체크리스트와 Gate 2 감사 보고서를 이 PR의 diff와 함께 검토하세요. **Approve**되면 `auto-release:eligible` PR은 자동으로 squash 병합되고, 배포 및 스모크 검증을 통과한 후 **`Release`** 로 닫힙니다 (상위 `Project` Issue에 속한 경우 모든 하위 Issue가 `Release`에 도달하면 통합 PR이 생성되며, 해당 통합 PR이 병합되면 상위 `Project`는 **`Done`** 으로 이동합니다).
