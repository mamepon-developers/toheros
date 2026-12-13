## Issue
Refs #{{ISSUE_NUMBER}}{{BASE_BRANCH_NOTE}}

## Resumo
Este Pull Request foi implementado automaticamente pelo Claude Code como uma tarefa elegível para IA.

## Fluxo de revisão e liberação automática (`InReview` → `Release`)
1. O **AI Review Gate (Gate 2)** reavalia o diff real (caminhos protegidos, limites de arquivos/linhas alterados, verificação de exclusão de testes e alinhamento com a especificação), publica o relatório de auditoria na Issue vinculada (#{{ISSUE_NUMBER}}) e adiciona `auto-release:eligible` a este PR (ou move a tarefa para `Wait` se for necessário julgamento humano).
2. Revise a checklist de critérios de aceitação e o relatório de auditoria do Gate 2 na Issue vinculada (#{{ISSUE_NUMBER}}) junto com o diff deste PR. Após a **aprovação**, um PR com `auto-release:eligible` é mesclado automaticamente via squash e fechado como **`Release`** depois que a implantação e a verificação smoke passarem (quando faz parte de uma Issue `Project` pai, um PR de integração é aberto quando todas as sub-issues chegam a `Release`, e o `Project` pai é movido para **`Done`** quando esse PR de integração é mesclado).
