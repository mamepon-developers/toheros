## Issue
Closes #{{ISSUE_NUMBER}}

## Resumen
Pull Request de integración que fusiona la rama de integración `{{HEAD_BRANCH}}` del Project padre "{{ISSUE_TITLE}}" en la rama predeterminada `{{BASE_BRANCH}}`.

{{PROJECT_OVERVIEW}}

## Cambios
Sub-issues integrados en `{{HEAD_BRANCH}}`:

{{SUB_ISSUE_LIST}}

## Revisión y fusión humanas
Este PR está **excluido de la puerta de revisión de IA (Gate 2) y de la fusión automática (`auto-release:eligible`)**. El diff de cada sub-issue ya se auditó en su PR individual; revisa el diff combinado frente a los objetivos del Project padre (#{{ISSUE_NUMBER}}), **apruébalo y fusiónalo manualmente**. Al fusionar este PR se cierra el Project padre (#{{ISSUE_NUMBER}}).
