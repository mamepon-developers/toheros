---
name: "📋 Especificação de tarefa (especificação manual)"
about: "Crie uma Issue com visão geral, arquivos alvo, checklist de critérios de aceitação e plano de testes (escolha Blank issue para que a IA investigue apenas a partir do título)"
title: ""
labels: []
assignees: []
---

<!-- ai-spec-generated -->
| Impact inicial | Severity inicial | Próxima ação (humano) |
| :---: | :---: | :--- |
| **Low** | **Low** | Revise e edite a especificação e, para implementação autônoma por IA, adicione os rótulos **`AI`** e **`status:ready`** (omita `AI` se um humano for implementá-la) |

## 1. Visão geral
<!-- Descreva o comportamento atual, o problema e o objetivo desta Issue -->


## 2. Investigação e arquivos candidatos
### Código relacionado e observações
- `path/to/target.ts`
  - Comportamento atual / ressalvas:

### Arquivos candidatos a alteração
- `path/to/file.ts` (resumo das alterações planejadas)

## 3. Critérios de aceitação
<!-- Na transição InProgress -> InReview, a IA verifica cada item em relação ao diff e aos resultados dos quality gates e marca os itens atendidos -->
- [ ] **Caso A / Requisito 1**
  - Entrada / condição:
  - Comportamento esperado:
- [ ] **Caso B / Requisito 2**
  - Entrada / condição:
  - Comportamento esperado:
- [ ] Não modificar nem excluir casos de teste existentes.
- [ ] Todos os quality gates definidos em `commands` (`lint` / `typecheck` / `build` / `test`) passam sem erros.

## 4. Plano de testes
- Liste os comandos de teste a executar e os pontos de verificação.

## 5. Justificativa do risco inicial
- Estimativa de arquivos e linhas alterados (dentro dos limites de 25 arquivos / 500 linhas):
- Confirmação de que os caminhos protegidos (`protectedGlobs`) não foram alterados:
- Justificativa para `Impact` / `Severity`:
