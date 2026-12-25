import { formatCiFailureDetail } from "../ciFailureDetail.ts";
import type {
  MessageCatalog,
  MetaPathMessageCatalog,
} from "../MessageCatalog.ts";

export const esMetaPathMessages: MetaPathMessageCatalog = {
  metaPathNoticeHeading:
    "### ⚠️ Cambios en Meta Path detectados (en espera de revisión humana)",
  metaPathNoticeBody: (ruleLabel, discussionLabel, aiLabel): string =>
    `Se detectaron cambios que coinciden con ${ruleLabel}. Este Pull Request se ha mantenido como **Draft** con la etiqueta \`${discussionLabel}\` asignada y la etiqueta \`${aiLabel}\` eliminada. La fusión y el procesamiento automáticos permanecen en pausa hasta la revisión y aprobación humanas.`,
  metaPathNoticePathsHeading:
    "**Rutas coincidentes y detalles de la infracción**:",
  metaPathDraftWaitIntro: (
    ruleLabel,
    pullRequestNumber,
    discussionLabel,
  ): string =>
    `Se detectaron cambios de meta path (${ruleLabel}) en Gate 2; se abrió/convirtió el Draft PR #${pullRequestNumber}, se asignó \`${discussionLabel}\` y se movió a \`Wait\`.`,
  metaPathMatchedPathsHeading: "**Rutas coincidentes**:",
  metaPathBlockedExecutionPathsReason:
    "Se omitieron el push de la rama y la creación del Pull Request porque los cambios incluyen archivos de definición de ejecución de CI/compilación; se movió a `Wait`.",
  metaPathSecretDetectedReason:
    "Se omitieron el push de la rama y la creación del Pull Request porque se detectó posible material secreto (encabezado de clave privada o patrón de token) en las líneas añadidas (valores omitidos).",
  metaPathPushFailedReason:
    "Error al hacer push de la rama con cambios de meta path (permisos insuficientes del token o protección de rama); se omitió la creación del Pull Request y se movió a `Wait`.",
  metaPathEmptyThinkDiffReason:
    "Se alcanzó la etapa Think, pero no se produjeron cambios de código (diff vacío); se omitió la creación del Pull Request y se movió a `Wait`.",
  metaPathDecideStoppedHeader:
    "**Detenido en la etapa Decide** (se omitieron la implementación posterior y la creación del Pull Request).",
  agentConfigDiffToolBlockedReason:
    "Se detectaron diferencias en archivos de configuración o instrucciones de Claude Code (`.claude/**`, `CLAUDE.md`, `.mcp.json`) respecto a la rama base o en el árbol de trabajo; se omitió la ejecución de IA con herramientas para evitar la ejecución de hooks o la inyección de instrucciones y se movió a `Wait`.",
  agentConfigInspectionFailedReason:
    "No se pudieron verificar las diferencias en archivos de configuración o instrucciones de Claude Code (`.claude/**`, `CLAUDE.md`, `.mcp.json`) respecto a la rama base; se omitió la ejecución de IA con herramientas por seguridad (fail-closed) y se movió a `Wait`.",
};

export const esMessages: MessageCatalog = {
  ...esMetaPathMessages,
  none: "(ninguno)",
  noBody: "(sin cuerpo)",
  unlimited: "ilimitado",
  noInvestigation: "(sin notas de investigación)",
  runLogSuffix: (url?: string | null): string => {
    const trimmed = typeof url === "string" ? url.trim() : "";
    return trimmed ? ` (registro de ejecución: ${trimmed})` : "";
  },
  detectedHardViolationsHeader:
    "**Infracciones de guardrails estrictos detectadas**:",
  projectIntegrationPrCreatedLine: (prRef: string, marker: string): string =>
    `${marker}\n## Pull Request\n\n- ${prRef}`,
  projectIntegrationPrPendingLine: (marker: string): string =>
    `${marker}\n## Pull Request\n\n- Pendiente (se crea automáticamente cuando todos los sub-issues lleguen a \`Release\`)`,
  waitReasonLabels: {
    human_decision_required: "Se requiere decisión humana",
    gate_rejected: "Rechazado por el gate",
    review_limit_exceeded: "Límite de iteraciones de revisión superado",
    execution_error: "Error de ejecución",
    release_hold: "Lanzamiento en espera",
  },
  waitEscalationComment: (reason: string): string =>
    `⚠️ **Movido a \`Wait\` porque se requiere una decisión humana**\n\n${reason}`,
  noOverview: "(sin resumen)",
  noSubIssues: "(sin sub-issues)",
  parentProjectBaseBranchNote: (
    parentIssueNumber: number | string,
    baseBranch: string,
  ): string =>
    `> 🔀 Este PR apunta a la rama de integración del Project padre #${parentIssueNumber} (base: \`${baseBranch}\`).`,
  allowedRiskCellSeparator: ", ",
  noAllowedRiskCells: "ninguna (todas requieren decisión humana)",
  gate1HumanDecisionLabelReason: (label: string): string =>
    `Se requiere acción humana porque la etiqueta \`${label}\` está asignada.`,
  gate1RiskOutsideAllowedMatrixReason: (allowedCells: string): string =>
    `El nivel de riesgo (Impact × Severity) está fuera de la matriz permitida para la implementación autónoma por IA; se requiere acción humana (permitidas: ${allowedCells}).`,
  gate2VerdictEligibleHeader: (impact: string, severity: string): string =>
    `✅ **Puerta de revisión de IA: apto para Auto-Release (\`Impact: ${impact}\` / \`Severity: ${severity}\`)**`,
  gate2VerdictWaitHeader: (impact: string, severity: string): string =>
    `🛑 **Puerta de revisión de IA: escalado a Wait (\`Impact: ${impact}\` / \`Severity: ${severity}\`)**`,
  gate2NextStepEligible:
    "Cuando un revisor humano **apruebe** este PR, pasará automáticamente al carril `Release` para la fusión y la verificación del lanzamiento.",
  gate2NextStepWait:
    "Se movió el estado del Kanban a **`Wait`** porque se superaron los umbrales de riesgo o la alineación con la especificación requiere revisión.",
  humanCommentHeading: (
    index: number | string,
    author: string,
    createdAt?: string | null,
  ): string =>
    `### Comentario ${index}: @${author}${createdAt ? ` (${createdAt})` : ""}`,
  commentTruncatedSuffix: "...(truncado por longitud)",
  noSupplementalComments: "(sin comentarios complementarios)",
  omittedOlderCommentsNotice: (count: number | string): string =>
    `*(se omitieron ${count} comentario(s) anterior(es) por el límite de caracteres)*`,
  revisionReviewWord: "revisión",
  revisionSummaryIntro: (
    mention: string,
    reviewRef: string,
    iteration: number | string,
    maxIterations: number | string,
  ): string =>
    `🔧 ${mention}Se atendieron los comentarios de ${reviewRef} (ronda ${iteration}/${maxIterations}).`,
  revisionResumedFromWaitNote:
    "⏯️ Atendido tras reanudar desde `Wait` mediante instrucción humana (`status:ready`).",
  revisionCommitLabel: (commitSha: string): string =>
    `**Commit**: ${commitSha}`,
  revisionSummaryHeading: "### Resumen de la revisión",
  revisionSummaryFailed: "(no se pudo generar el resumen)",
  revisionChangedFilesHeading: "### Archivos modificados",
  revisionSummaryTruncatedNotice: "\n\n…(truncado por el límite de caracteres)",
  reviewOverallCommentHeading: (author: string): string =>
    `### Comentario general de la revisión (@${author})`,
  reviewInlineCommentsHeading: "### Comentarios en línea por archivo y línea",
  reviewInlineItemHeading: (
    index: number | string,
    location: string,
    author: string,
  ): string => `#### Comentario ${index}: \`${location}\` (@${author})`,
  revisionMaxIterationsExceededReason: (
    maxIterations: number | string,
    iteration: number | string,
  ): string =>
    `Se superó el límite de revisiones automáticas (${maxIterations}) (intento ${iteration}).`,
  revisionNoActionableFeedbackReason:
    "La solicitud de cambios no contiene comentarios accionables.",
  autoRebaseDisabledWaitReason:
    "Se escala a Wait porque el rebase automático está desactivado.",
  protectedPathConflictReason: (filePath: string): string =>
    `Conflicto en una ruta protegida (\`${filePath}\`).`,
  anthropicAuthMissingReason:
    "La autenticación de Anthropic no está configurada.",
  specBlankDecisionDefaultReason:
    "Se necesitan decisiones de diseño o aclaraciones de requisitos para finalizar la especificación.",
  specBlankIssueDecisionComment: (h, r, imp, sev): string =>
    `⚠️ **Se requiere decisión humana (Status: \`Backlog\`)**: Se mantuvo sin cambios el cuerpo del Issue que solo tiene título, se dejó el Status en **\`Backlog\`** y se asignó la etiqueta \`${h}\`.\n\n**Preguntas**: ${r}\n\n- Impact inicial: **${imp}** / Severity inicial: **${sev}**`,
  specBannerDefaultReason:
    "Se necesitan decisiones de diseño para finalizar la especificación.",
  specHumanDecisionBanner: (_h, r): string =>
    `> ⚠️ **Se recomienda una revisión humana**: ${r}\n\n`,
  specAuthorNotesBlock: (n): string => `> **Notas del autor**: ${n}\n\n`,
  defaultAcceptanceCriteriaLine: (tc, t): string =>
    `- [ ] \`${tc}\` y \`${t}\` pasan sin errores.`,
  defaultTestPlanLine: (t): string =>
    `- Ejecutar \`${t}\` y confirmar que todas las pruebas pasan.`,
  specInvestigationErrorComment: (h): string =>
    `⚠️ **Se produjo un error durante la investigación previa**: Se dejó el Status en **\`Backlog\`** y se asignó la etiqueta \`${h}\`.`,
  decomposeNeedsDecisionDefault:
    "Los requisitos del Project implican decisiones de diseño que impidieron determinar de forma única una división segura en sub-issues.",
  decomposeNeedsDecisionReason: (r, ai): string =>
    `${r}\n\nAñade detalles al cuerpo o a los comentarios del Issue y vuelve a aplicar la etiqueta \`status:taskgroup\` (y \`${ai}\`).`,
  projectIntegrationBranchNote: (proj, def): string =>
    `Rama de integración: \`${proj}\` (base: \`${def}\`) — Los PR de los sub-issues apuntarán a esta rama.`,
  decomposeHumanTaskBanner: (ai): string =>
    `> ⚠️ **Tarea a cargo de un humano (Status: \`Backlog\`)**: Se omitió la etiqueta \`${ai}\` porque esta tarea afecta rutas protegidas o supera los umbrales de riesgo.\n\n`,
  decomposeParentProjectNote: (p, s, tot): string =>
    `> **Project padre**: #${p} (orden recomendado: paso ${s}/${tot})\n\n`,
  humanHandledBadge: "👤 Humano",
  decomposedSubIssuesHeading: "## Sub-issues desglosados",
  decomposeCriticalPathHeading: "### Ruta crítica",
  decomposeCriticalPathAdvisoryNote:
    "_Nota: Solo referencia. No se fuerza el orden de inicio ni las transiciones de estado de las sub-issues._",
  decomposeCriticalPathLine: (path, steps): string =>
    `${path} (${steps} paso(s))`,
  decomposeDependsOnNote: (refs): string => ` / Depende de: ${refs}`,
  decomposedCompleteComment: (cnt, note, sum, list): string =>
    `🗂️ **División de tareas del Project completada (se crearon ${cnt} sub-issue(s))**:\n\n${note}\n\n${sum ? `${sum}\n\n` : ""}${list}`,
  decomposeUnregisteredRepoFallbackWarning: (step, repo): string =>
    `⚠️ Tarea ${step}: El repositorio de destino \`${repo}\` no está registrado; se recurrió a crear el sub-issue en este repositorio.`,
  decomposeChildRepositoryRequirementBody: (
    parentRef,
    overview,
    acceptanceCriteria,
  ): string =>
    `## Resumen\n\n${overview}\n\n## Issue padre\n\n${parentRef} (Consulte el documento de integración. La especificación detallada será elaborada por \`write-spec\` en este repositorio.)\n\n## Notas de criterios de aceptación\n\n${acceptanceCriteria}`,
  decomposePartialChildrenNote: (refs): string =>
    `\n\n> ℹ️ Sub-issues ya creados: ${refs}`,
  decomposeErrorWaitReason: (log, partial): string =>
    `Se produjo un error durante la división de tareas del Project${log}.${partial}`,
  releaseDeploySuccessComment:
    "🚀 **El despliegue de Release y la comprobación de salud (smoke) se completaron con éxito**: Se alcanzó **`Release`** y se cerró este Issue como completado.",
  releaseDeployErrorWaitReason: (log): string =>
    `Se produjo un problema durante el despliegue de Release o la verificación smoke${log}.`,
  discoveryDefaultFocusAreas:
    "Todo el repositorio (excepto las rutas protegidas)",
  discoveryParentAccessDenied: (parent, child, code): string =>
    `Se omitió la creación de un Issue de mejora desde ${child} porque no se pudo acceder a los Issues del repositorio principal ${parent} (${code}). Compruebe que la GitHub App esté instalada en el repositorio principal con el permiso \`Issues: Read and write\`.`,
  discoveryParentChildUnregistered: (parent, child): string =>
    `Se omitió la creación de un Issue de mejora desde ${child} porque ${child} no está registrado en \`repositories.children\` del repositorio principal ${parent}.`,
  discoveryParentConfigUnreadable: (parent, child): string =>
    `Se omitió la creación de un Issue de mejora desde ${child} porque no se pudo leer la configuración del repositorio principal ${parent}.`,
  discoveryParentQuotaLimitItem: (name, limit, currentCount): string =>
    `\`${name}\`: límite ${limit} / actual ${currentCount}`,
  discoveryParentQuotaReached: (parent, child, reachedLimitsSummary): string =>
    `Se omitió la creación de un Issue de mejora desde ${child} porque se alcanzó el límite de Issues descubiertos en el repositorio principal ${parent} (${reachedLimitsSummary}).`,
  noFeedbackBody: "(sin contenido de comentarios)",
  noDiff: "(sin diff)",
  noLinkedIssue: "(sin Issue vinculado)",
  noLinkedIssueBody: "(sin cuerpo del Issue vinculado)",
  allQualityGatesPassed: "Todas las puertas de calidad se superaron",
  implementResumeReviewSection: (pr, fb, diff): string =>
    `## Comentarios de revisión del PR existente #${pr} (reanudado desde Wait)\nSe continúa desde la rama del PR existente. Atiende todos los comentarios de revisión siguientes.\n\n${fb}\n\n### Diff actual del PR\n\`\`\`diff\n${diff}\n\`\`\``,
  implementErrorWaitReason: (log): string =>
    `Se produjo un problema durante la implementación autónoma o las puertas de calidad${log}.`,
  qualityGateFailureDetail: (block, truncated): string =>
    `❌ **Falló una puerta de calidad**. Detalles del fallo (extracto final):${truncated ? "\n(La salida era larga; solo se muestra el final.)" : ""}\n\n${block}`,
  gate2CiFailedWaitComment: (pr, detail): string =>
    `❌ **Gate 2 (comprobación de calidad de CI del PR #${pr}) falló — movido a \`Wait\`**: Se requieren revisión y decisión humanas.${formatCiFailureDetail(detail)}`,
  gate2DisabledEligibleComment: (pr): string =>
    `✅ **Puerta de revisión de IA: apto para Auto-Release (auditoría de diff y riesgo de Gate 2 omitida por configuración)**\n\nSe superaron las comprobaciones de calidad de CI y se añadió \`auto-release:eligible\` al PR #${pr}.`,
  gate2SkipAiHardViolationReason:
    "Se omitió el juicio de IA por un veredicto determinista (una infracción de guardrail estricto confirmó `Wait`).",
  gate2SkipAiChecksDisabledReason:
    "Se omitió el juicio de IA por un veredicto determinista (`gate2.checkRiskMatrix` y `gate2.checkSpecAlignment` están ambos desactivados).",
  gate2RiskMatrixDisallowedReason: (impact, severity, allowedCells): string =>
    `\`${impact} × ${severity}\` no está permitido por gate2.riskMatrix (permitido: ${allowedCells}).`,
  gate2SpecAlignmentDisallowedReason:
    "Marcado como no alineado con la especificación (`spec_aligned: false`) por gate2.checkSpecAlignment.",
  gate3ReasonOk: "Se cumplen todas las condiciones de Gate 3.",
  gate3ReasonDisabled: "El merge automático de Gate 3 está desactivado.",
  gate3ReasonMissingAiLabel: "Falta la etiqueta `AI`.",
  gate3ReasonMissingEligibleLabel: "Falta la etiqueta `auto-release:eligible`.",
  gate3ReasonBlockedLabel: "Hay una etiqueta de bloqueo asignada.",
  gate3ReasonWaitLabel: "La etiqueta `Wait` está asignada.",
  gate3ReasonMissingRiskLabels:
    "Faltan las etiquetas de riesgo (Impact / Severity).",
  gate3ReasonRiskNotAllowed:
    "El riesgo no está permitido por la matriz de riesgos.",
  gate3ReasonTooManyFiles:
    "El número de archivos modificados supera el límite.",
  gate3ReasonTooManyLines: "El número de líneas modificadas supera el límite.",
  gate3ReasonProtectedPathChanged: "Se modificó una ruta protegida.",
  gate3ReasonCiNotSuccess: "El CI no ha tenido éxito.",
  gate3ReasonNotMergeable: "El PR no se puede fusionar.",
  gate3ReasonDirty: "El PR tiene conflictos con la rama base.",
  gate3ReasonUnresolvedReviewComments:
    "Quedan comentarios de revisión sin resolver.",
  gate3ReasonReleaseCandidatePr:
    "Los PR candidatos a release (feature/tag-*) nunca se fusionan automáticamente.",
  gate3ReasonParentProjectPr: "Es un PR de integración de un Project padre.",
  gate3ReasonProjectChildPr:
    "Los PR hijos de un Project (hacia la rama de integración) están excluidos de la fusión automática.",
  gate3MergedComment: (pr): string =>
    `✅ **Gate 3: el PR #${pr} se fusionó automáticamente.**`,
  gate3NotAllowedComment: (pr, reason): string =>
    `⏸️ **Gate 3: el PR #${pr} no se fusionó automáticamente** (${reason})\n\nEsperando el Approve y el merge de una persona.`,
  reviseHoldWaitReason: (pr, r): string =>
    `Se retuvo la revisión automática del PR #${pr}: ${r}`,
  revisePushedComment: (pr, it, mx): string =>
    `🔄 **Se enviaron las correcciones de revisión al PR #${pr} (ronda ${it}/${mx})**: Se devolvió el estado a \`InReview\` para una nueva auditoría.`,
  reviseErrorWaitReason: (pr, log): string =>
    `Se produjo un problema al revisar el PR #${pr}${log}.`,
  promoteHoldWaitReason: (pr, r, log): string =>
    `Se retuvo la fusión automática del PR #${pr}: ${r}${log ? `\n${log.trim()}` : ""}`,
  promoteDirectMergeFailedNoRebaseReason:
    "La fusión directa falló y el rebase automático está desactivado.",
  promoteApprovedShaStaleComment: (pr, sha): string =>
    `⏸️ **PR #${pr}**: Auto-merge was skipped because new commits were pushed after the approved commit (\`${sha}\`). Please re-approve the latest commit.`,
  promoteAutoRebaseMergedComment: (pr, base): string =>
    `🔄 **El PR #${pr} se rebasó automáticamente sobre el último \`${base}\`, superó las puertas de calidad y la reverificación de guardrails, y se fusionó automáticamente**.`,
  advanceIntegrationPrOpenedComment: (prRef, head, base): string =>
    `🔀 **PR de integración creado**: Como todos los sub-issues llegaron a \`Release\`, se abrió el PR de integración ${prRef} (\`${head}\` → \`${base}\`). Tras la revisión y fusión humanas, este Issue de Project se cerrará automáticamente y pasará a \`Done\`.`,
  decisionRiskElevatedComment: (changes, detail): string =>
    `⬆️ **Etiquetas de riesgo elevadas según la estimación del modelo de decisión** (${changes})${detail ? `\n\n${detail}` : ""}`,
};
