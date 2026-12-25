import { formatCiFailureDetail } from "../ciFailureDetail.ts";
import type {
  MessageCatalog,
  MetaPathMessageCatalog,
} from "../MessageCatalog.ts";

export const ptMetaPathMessages: MetaPathMessageCatalog = {
  metaPathNoticeHeading:
    "### ⚠️ Alterações de Meta Path detectadas (aguardando revisão humana)",
  metaPathNoticeBody: (ruleLabel, discussionLabel, aiLabel): string =>
    `Foram detectadas alterações correspondentes a ${ruleLabel}. Este Pull Request foi mantido como **Draft**, com o rótulo \`${discussionLabel}\` aplicado e o rótulo \`${aiLabel}\` removido. O merge e o processamento automáticos permanecem pausados até a revisão e aprovação humanas.`,
  metaPathNoticePathsHeading:
    "**Caminhos correspondentes e detalhes da violação**:",
  metaPathDraftWaitIntro: (
    ruleLabel,
    pullRequestNumber,
    discussionLabel,
  ): string =>
    `Alterações de meta path (${ruleLabel}) detectadas no Gate 2; Draft PR #${pullRequestNumber} aberto/convertido, rótulo \`${discussionLabel}\` aplicado e movido para \`Wait\`.`,
  metaPathMatchedPathsHeading: "**Caminhos correspondentes**:",
  metaPathBlockedExecutionPathsReason:
    "O push da branch e a criação do Pull Request foram ignorados porque as alterações incluem arquivos de definição de execução de CI/build; movido para `Wait`.",
  metaPathSecretDetectedReason:
    "O push da branch e a criação do Pull Request foram ignorados porque possível material secreto (cabeçalho de chave privada ou padrão de token) foi detectado nas linhas adicionadas (valores omitidos).",
  metaPathPushFailedReason:
    "Falha ao fazer push da branch contendo alterações de meta path (permissões insuficientes do token ou proteção de branch); a criação do Pull Request foi ignorada e o status foi movido para `Wait`.",
  metaPathEmptyThinkDiffReason:
    "A etapa Think foi alcançada, mas nenhuma alteração de código (diff vazio) foi produzida; a criação do Pull Request foi ignorada e o status foi movido para `Wait`.",
  metaPathDecideStoppedHeader:
    "**Interrompido na etapa Decide** (a implementação subsequente e a criação do Pull Request foram ignoradas).",
  agentConfigDiffToolBlockedReason:
    "Foram detectadas diferenças nos arquivos de configuração ou instruções do Claude Code (`.claude/**`, `CLAUDE.md`, `.mcp.json`) em relação à branch base ou na árvore de trabalho; a execução de IA com ferramentas foi ignorada para evitar execução de hooks ou injeção de prompt e o status foi movido para `Wait`.",
  agentConfigInspectionFailedReason:
    "Não foi possível verificar diferenças nos arquivos de configuração ou instruções do Claude Code (`.claude/**`, `CLAUDE.md`, `.mcp.json`) em relação à branch base; a execução de IA com ferramentas foi ignorada por segurança (fail-closed) e o status foi movido para `Wait`.",
};

export const ptMessages: MessageCatalog = {
  ...ptMetaPathMessages,
  none: "(nenhum)",
  noBody: "(sem corpo)",
  unlimited: "ilimitado",
  noInvestigation: "(sem notas de investigação)",
  runLogSuffix: (url?: string | null): string => {
    const trimmed = typeof url === "string" ? url.trim() : "";
    return trimmed ? ` (log de execução: ${trimmed})` : "";
  },
  detectedHardViolationsHeader:
    "**Violações rígidas de guardrail detectadas**:",
  projectIntegrationPrCreatedLine: (prRef: string, marker: string): string =>
    `${marker}\n## Pull Request\n\n- ${prRef}`,
  projectIntegrationPrPendingLine: (marker: string): string =>
    `${marker}\n## Pull Request\n\n- Pendente (criado automaticamente quando todas as sub-issues chegarem a \`Release\`)`,
  waitReasonLabels: {
    human_decision_required: "Decisão humana necessária",
    gate_rejected: "Rejeitado pelo gate",
    review_limit_exceeded: "Limite de iterações de revisão excedido",
    execution_error: "Erro de execução",
    release_hold: "Release em espera",
  },
  waitEscalationComment: (reason: string): string =>
    `⚠️ **Movido para \`Wait\` porque é necessária uma decisão humana**\n\n${reason}`,
  noOverview: "(sem visão geral)",
  noSubIssues: "(sem sub-issues)",
  parentProjectBaseBranchNote: (
    parentIssueNumber: number | string,
    baseBranch: string,
  ): string =>
    `> 🔀 Este PR tem como destino a branch de integração do Project pai #${parentIssueNumber} (base: \`${baseBranch}\`).`,
  allowedRiskCellSeparator: ", ",
  noAllowedRiskCells: "nenhuma (todas exigem decisão humana)",
  gate1HumanDecisionLabelReason: (label: string): string =>
    `É necessária ação humana porque o rótulo \`${label}\` está aplicado.`,
  gate1RiskOutsideAllowedMatrixReason: (allowedCells: string): string =>
    `O nível de risco (Impact × Severity) está fora da matriz permitida para implementação autônoma por IA; é necessária ação humana (permitido: ${allowedCells}).`,
  gate2VerdictEligibleHeader: (impact: string, severity: string): string =>
    `✅ **AI Review Gate: Elegível para liberação automática (\`Impact: ${impact}\` / \`Severity: ${severity}\`)**`,
  gate2VerdictWaitHeader: (impact: string, severity: string): string =>
    `🛑 **AI Review Gate: Escalado para Wait (\`Impact: ${impact}\` / \`Severity: ${severity}\`)**`,
  gate2NextStepEligible:
    "Assim que um revisor humano **aprovar** este PR, ele será movido automaticamente para a raia `Release` para merge e verificação da liberação.",
  gate2NextStepWait:
    "O status do Kanban foi movido para **`Wait`** porque os limites de risco foram excedidos ou o alinhamento com a especificação exige revisão.",
  humanCommentHeading: (
    index: number | string,
    author: string,
    createdAt?: string | null,
  ): string =>
    `### Comentário ${index}: @${author}${createdAt ? ` (${createdAt})` : ""}`,
  commentTruncatedSuffix: "...(truncado devido ao tamanho)",
  noSupplementalComments: "(sem comentários complementares)",
  omittedOlderCommentsNotice: (count: number | string): string =>
    `*(${count} comentário(s) mais antigo(s) omitido(s) devido ao limite de caracteres)*`,
  revisionReviewWord: "revisão",
  revisionSummaryIntro: (
    mention: string,
    reviewRef: string,
    iteration: number | string,
    maxIterations: number | string,
  ): string =>
    `🔧 ${mention}O feedback de ${reviewRef} foi tratado (Rodada ${iteration}/${maxIterations}).`,
  revisionResumedFromWaitNote:
    "⏯️ Tratado após retomar de `Wait` por instrução humana (`status:ready`).",
  revisionCommitLabel: (commitSha: string): string =>
    `**Commit**: ${commitSha}`,
  revisionSummaryHeading: "### Resumo da revisão",
  revisionSummaryFailed: "(falha ao gerar o resumo)",
  revisionChangedFilesHeading: "### Arquivos alterados",
  revisionSummaryTruncatedNotice:
    "\n\n…(truncado devido ao limite de caracteres)",
  reviewOverallCommentHeading: (author: string): string =>
    `### Comentário geral da revisão (@${author})`,
  reviewInlineCommentsHeading: "### Comentários em linha por arquivo e linha",
  reviewInlineItemHeading: (
    index: number | string,
    location: string,
    author: string,
  ): string => `#### Comentário ${index}: \`${location}\` (@${author})`,
  revisionMaxIterationsExceededReason: (
    maxIterations: number | string,
    iteration: number | string,
  ): string =>
    `Limite de revisões automáticas (${maxIterations}) excedido (tentativa ${iteration}).`,
  revisionNoActionableFeedbackReason:
    "A solicitação de alteração não contém feedback acionável.",
  autoRebaseDisabledWaitReason:
    "Escalando para Wait porque o rebase automático está desativado.",
  protectedPathConflictReason: (filePath: string): string =>
    `Conflito em caminho protegido (\`${filePath}\`).`,
  anthropicAuthMissingReason:
    "A autenticação da Anthropic não está configurada.",
  specBlankDecisionDefaultReason:
    "São necessárias decisões de design ou esclarecimentos de requisitos para finalizar a especificação.",
  specBlankIssueDecisionComment: (h, r, imp, sev): string =>
    `⚠️ **Decisão humana necessária (Status: \`Backlog\`)**: O corpo da Issue contendo apenas o título foi mantido sem alterações, o Status permaneceu como **\`Backlog\`** e o rótulo \`${h}\` foi aplicado.\n\n**Perguntas**: ${r}\n\n- Impact inicial: **${imp}** / Severity inicial: **${sev}**`,
  specBannerDefaultReason:
    "São necessárias decisões de design para finalizar a especificação.",
  specHumanDecisionBanner: (_h, r): string =>
    `> ⚠️ **Recomenda-se revisão humana**: ${r}\n\n`,
  specAuthorNotesBlock: (n): string => `> **Notas do autor**: ${n}\n\n`,
  defaultAcceptanceCriteriaLine: (tc, t): string =>
    `- [ ] \`${tc}\` e \`${t}\` passam sem erros.`,
  defaultTestPlanLine: (t): string =>
    `- Execute \`${t}\` e confirme que todos os testes passam.`,
  specInvestigationErrorComment: (h): string =>
    `⚠️ **Ocorreu um erro durante a investigação prévia**: O Status permaneceu como **\`Backlog\`** e o rótulo \`${h}\` foi aplicado.`,
  decomposeNeedsDecisionDefault:
    "Os requisitos do Project envolvem decisões de design que impediram determinar de forma única uma divisão segura em sub-issues.",
  decomposeNeedsDecisionReason: (r, ai): string =>
    `${r}\n\nAdicione detalhes ao corpo ou aos comentários da Issue e aplique novamente o rótulo \`status:taskgroup\` (e \`${ai}\`).`,
  projectIntegrationBranchNote: (proj, def): string =>
    `Branch de integração: \`${proj}\` (base: \`${def}\`) — Os PRs das sub-issues terão esta branch como destino.`,
  decomposeHumanTaskBanner: (ai): string =>
    `> ⚠️ **Tarefa tratada por humanos (Status: \`Backlog\`)**: O rótulo \`${ai}\` foi omitido porque esta tarefa envolve caminhos protegidos ou excede os limites de risco.\n\n`,
  decomposeParentProjectNote: (p, s, tot): string =>
    `> **Project pai**: #${p} (Ordem recomendada: Etapa ${s}/${tot})\n\n`,
  humanHandledBadge: "👤 Humano",
  decomposedSubIssuesHeading: "## Sub-issues decompostas",
  decomposeCriticalPathHeading: "### Caminho crítico",
  decomposeCriticalPathAdvisoryNote:
    "_Nota: Apenas exibição de referência. A ordem de início e as transições de status das sub-issues não são impostas._",
  decomposeCriticalPathLine: (path, steps): string =>
    `${path} (${steps} etapa(s))`,
  decomposeDependsOnNote: (refs): string => ` / Depende de: ${refs}`,
  decomposedCompleteComment: (cnt, note, sum, list): string =>
    `🗂️ **Decomposição de tarefas do Project concluída (${cnt} sub-issue(s) criada(s))**:\n\n${note}\n\n${sum ? `${sum}\n\n` : ""}${list}`,
  decomposeUnregisteredRepoFallbackWarning: (step, repo): string =>
    `⚠️ Tarefa ${step}: O repositório de destino \`${repo}\` não está registrado; usou-se fallback criando a sub-issue neste repositório.`,
  decomposeChildRepositoryRequirementBody: (
    parentRef,
    overview,
    acceptanceCriteria,
  ): string =>
    `## Visão geral\n\n${overview}\n\n## Issue pai\n\n${parentRef} (Consulte o documento de integração. A especificação detalhada será elaborada por \`write-spec\` neste repositório.)\n\n## Notas de critérios de aceitação\n\n${acceptanceCriteria}`,
  decomposePartialChildrenNote: (refs): string =>
    `\n\n> ℹ️ Sub-issues já criadas: ${refs}`,
  decomposeErrorWaitReason: (log, partial): string =>
    `Ocorreu um erro durante a decomposição de tarefas do Project${log}.${partial}`,
  releaseDeploySuccessComment:
    "🚀 **Implantação da liberação e verificação de saúde (smoke) bem-sucedidas**: Chegou a **`Release`** e esta Issue foi fechada como concluída.",
  releaseDeployErrorWaitReason: (log): string =>
    `Ocorreu um problema durante a implantação da liberação ou a verificação smoke${log}.`,
  discoveryDefaultFocusAreas:
    "Repositório inteiro (excluindo caminhos protegidos)",
  discoveryParentAccessDenied: (parent, child, code): string =>
    `A criação de uma Issue de melhoria a partir de ${child} foi ignorada porque não foi possível acessar as Issues do repositório pai ${parent} (${code}). Verifique se a GitHub App está instalada no repositório pai com a permissão \`Issues: Read and write\`.`,
  discoveryParentChildUnregistered: (parent, child): string =>
    `A criação de uma Issue de melhoria a partir de ${child} foi ignorada porque ${child} não está registrado em \`repositories.children\` do repositório pai ${parent}.`,
  discoveryParentConfigUnreadable: (parent, child): string =>
    `A criação de uma Issue de melhoria a partir de ${child} foi ignorada porque não foi possível ler a configuração do repositório pai ${parent}.`,
  discoveryParentQuotaLimitItem: (name, limit, currentCount): string =>
    `\`${name}\`: limite ${limit} / atual ${currentCount}`,
  discoveryParentQuotaReached: (parent, child, reachedLimitsSummary): string =>
    `A criação de uma Issue de melhoria a partir de ${child} foi ignorada porque o limite de Issues descobertas para o repositório pai ${parent} foi atingido (${reachedLimitsSummary}).`,
  noFeedbackBody: "(sem corpo de feedback)",
  noDiff: "(sem diff)",
  noLinkedIssue: "(sem Issue vinculada)",
  noLinkedIssueBody: "(sem corpo da Issue vinculada)",
  allQualityGatesPassed: "Todos os quality gates passaram",
  implementResumeReviewSection: (pr, fb, diff): string =>
    `## Feedback de revisão no PR existente #${pr} (retomado de Wait)\nContinuando a partir da branch do PR existente. Trate todo o feedback de revisão abaixo.\n\n${fb}\n\n### Diff atual do PR\n\`\`\`diff\n${diff}\n\`\`\``,
  implementErrorWaitReason: (log): string =>
    `Ocorreu um problema durante a implementação autônoma ou os quality gates${log}.`,
  qualityGateFailureDetail: (block, truncated): string =>
    `❌ **Um quality gate falhou**. Detalhes da falha (trecho final):${truncated ? "\n(A saída era longa; apenas o final é exibido.)" : ""}\n\n${block}`,
  gate2CiFailedWaitComment: (pr, detail): string =>
    `❌ **O Gate 2 (verificação de qualidade de CI do PR #${pr}) falhou — movido para \`Wait\`**: São necessárias revisão e decisão humanas.${formatCiFailureDetail(detail)}`,
  gate2DisabledEligibleComment: (pr): string =>
    `✅ **AI Review Gate: Elegível para liberação automática (auditoria de diff e risco do Gate 2 ignorada pela configuração)**\n\nAs verificações de qualidade de CI passaram e \`auto-release:eligible\` foi adicionado ao PR #${pr}.`,
  gate2SkipAiHardViolationReason:
    "Julgamento por IA ignorado devido a veredito determinístico (violação rígida de guardrail confirmou `Wait`).",
  gate2SkipAiChecksDisabledReason:
    "Julgamento por IA ignorado devido a veredito determinístico (`gate2.checkRiskMatrix` e `gate2.checkSpecAlignment` estão ambos desativados).",
  gate2RiskMatrixDisallowedReason: (impact, severity, allowedCells): string =>
    `\`${impact} × ${severity}\` não é permitido por gate2.riskMatrix (permitido: ${allowedCells}).`,
  gate2SpecAlignmentDisallowedReason:
    "Marcado como não alinhado à especificação (`spec_aligned: false`) por gate2.checkSpecAlignment.",
  gate3ReasonOk: "Todas as condições do Gate 3 foram atendidas.",
  gate3ReasonDisabled: "O merge automático do Gate 3 está desativado.",
  gate3ReasonMissingAiLabel: "O label `AI` está ausente.",
  gate3ReasonMissingEligibleLabel:
    "O label `auto-release:eligible` está ausente.",
  gate3ReasonBlockedLabel: "Há um label de bloqueio atribuído.",
  gate3ReasonWaitLabel: "O label `Wait` está atribuído.",
  gate3ReasonMissingRiskLabels:
    "Os labels de risco (Impact / Severity) estão ausentes.",
  gate3ReasonRiskNotAllowed: "O risco não é permitido pela matriz de riscos.",
  gate3ReasonTooManyFiles: "O número de arquivos alterados excede o limite.",
  gate3ReasonTooManyLines: "O número de linhas alteradas excede o limite.",
  gate3ReasonProtectedPathChanged: "Um caminho protegido foi alterado.",
  gate3ReasonCiNotSuccess: "O CI não foi bem-sucedido.",
  gate3ReasonNotMergeable: "O PR não pode ser mesclado.",
  gate3ReasonDirty: "O PR tem conflitos com a branch base.",
  gate3ReasonUnresolvedReviewComments:
    "Restam comentários de revisão não resolvidos.",
  gate3ReasonReleaseCandidatePr:
    "PRs candidatos a release (feature/tag-*) nunca são mesclados automaticamente.",
  gate3ReasonParentProjectPr: "É um PR de integração de um Project pai.",
  gate3ReasonProjectChildPr:
    "PRs filhos de um Project (para o branch de integração) estão excluídos do merge automático.",
  gate3MergedComment: (pr): string =>
    `✅ **Gate 3: o PR #${pr} foi mesclado automaticamente.**`,
  gate3NotAllowedComment: (pr, reason): string =>
    `⏸️ **Gate 3: o PR #${pr} não foi mesclado automaticamente** (${reason})\n\nAguardando o Approve e o merge de uma pessoa.`,
  reviseHoldWaitReason: (pr, r): string =>
    `Revisão automática do PR #${pr} suspensa: ${r}`,
  revisePushedComment: (pr, it, mx): string =>
    `🔄 **PR #${pr} atualizado com as correções da revisão (Rodada ${it}/${mx})**: O status voltou para \`InReview\` para nova auditoria.`,
  reviseErrorWaitReason: (pr, log): string =>
    `Ocorreu um problema ao revisar o PR #${pr}${log}.`,
  promoteHoldWaitReason: (pr, r, log): string =>
    `Merge automático do PR #${pr} suspenso: ${r}${log ? `\n${log.trim()}` : ""}`,
  promoteDirectMergeFailedNoRebaseReason:
    "O merge direto falhou e o rebase automático está desativado.",
  promoteApprovedShaStaleComment: (pr, sha): string =>
    `⏸️ **PR #${pr}**: Auto-merge was skipped because new commits were pushed after the approved commit (\`${sha}\`). Please re-approve the latest commit.`,
  promoteAutoRebaseMergedComment: (pr, base): string =>
    `🔄 **O PR #${pr} foi rebaseado automaticamente sobre o \`${base}\` mais recente, passou nos quality gates e na reverificação de guardrails, e foi mesclado automaticamente**.`,
  advanceIntegrationPrOpenedComment: (prRef, head, base): string =>
    `🔀 **PR de integração criado**: Como todas as sub-issues chegaram a \`Release\`, o PR de integração ${prRef} (\`${head}\` → \`${base}\`) foi aberto. Após a revisão e o merge por um humano, esta Issue de Project será fechada automaticamente e movida para \`Done\`.`,
  decisionRiskElevatedComment: (changes, detail): string =>
    `⬆️ **Labels de risco elevadas com base na estimativa do modelo de decisão** (${changes})${detail ? `\n\n${detail}` : ""}`,
};
