import { formatCiFailureDetail } from "../ciFailureDetail.ts";
import type {
  MessageCatalog,
  MetaPathMessageCatalog,
} from "../MessageCatalog.ts";

export const frMetaPathMessages: MetaPathMessageCatalog = {
  metaPathNoticeHeading:
    "### ⚠️ Modifications de Meta Path détectées (en attente de revue humaine)",
  metaPathNoticeBody: (ruleLabel, discussionLabel, aiLabel): string =>
    `Des modifications correspondant à ${ruleLabel} ont été détectées. Cette Pull Request est maintenue en **Draft** avec le label \`${discussionLabel}\` attaché et le label \`${aiLabel}\` retiré. La fusion et le traitement automatiques restent suspendus jusqu'à la revue et l'approbation humaines.`,
  metaPathNoticePathsHeading:
    "**Chemins correspondants et détails de la violation** :",
  metaPathDraftWaitIntro: (
    ruleLabel,
    pullRequestNumber,
    discussionLabel,
  ): string =>
    `Modifications de meta path (${ruleLabel}) détectées dans la Gate 2 ; Draft PR #${pullRequestNumber} ouverte/convertie, label \`${discussionLabel}\` attaché et statut déplacé vers \`Wait\`.`,
  metaPathMatchedPathsHeading: "**Chemins correspondants** :",
  metaPathBlockedExecutionPathsReason:
    "Le push de la branche et la création de la Pull Request ont été ignorés car les modifications incluent des fichiers de définition d'exécution CI/build ; déplacé vers `Wait`.",
  metaPathSecretDetectedReason:
    "Le push de la branche et la création de la Pull Request ont été ignorés car un secret potentiel (en-tête de clé privée ou motif de jeton) a été détecté dans les lignes ajoutées (valeurs omises).",
  metaPathPushFailedReason:
    "Échec du push de la branche contenant des modifications de meta path (autorisations de jeton insuffisantes ou protection de branche) ; création de la Pull Request ignorée et statut déplacé vers `Wait`.",
  metaPathEmptyThinkDiffReason:
    "L'étape Think a été atteinte, mais aucune modification de code (diff vide) n'a été produite ; création de la Pull Request ignorée et statut déplacé vers `Wait`.",
  metaPathDecideStoppedHeader:
    "**Arrêté à l'étape Decide** (l'implémentation suivante et la création de la Pull Request ont été ignorées).",
  agentConfigDiffToolBlockedReason:
    "Des différences dans les fichiers de configuration ou d'instructions Claude Code (`.claude/**`, `CLAUDE.md`, `.mcp.json`) par rapport à la branche de base ou dans l'arbre de travail ont été détectées ; exécution IA avec outils ignorée afin d'empêcher l'exécution de hooks ou l'injection d'instructions, et statut déplacé vers `Wait`.",
  agentConfigInspectionFailedReason:
    "Impossible de vérifier les différences dans les fichiers de configuration ou d'instructions Claude Code (`.claude/**`, `CLAUDE.md`, `.mcp.json`) par rapport à la branche de base ; exécution IA avec outils ignorée par sécurité (fail-closed) et statut déplacé vers `Wait`.",
};

export const frMessages: MessageCatalog = {
  ...frMetaPathMessages,
  none: "(aucun)",
  noBody: "(aucun contenu)",
  unlimited: "illimité",
  noInvestigation: "(aucune note d'investigation)",
  runLogSuffix: (url?: string | null): string => {
    const trimmed = typeof url === "string" ? url.trim() : "";
    return trimmed ? ` (journal d'exécution : ${trimmed})` : "";
  },
  detectedHardViolationsHeader:
    "**Violations de garde-fous stricts détectées** :",
  projectIntegrationPrCreatedLine: (prRef: string, marker: string): string =>
    `${marker}\n## Pull Request\n\n- ${prRef}`,
  projectIntegrationPrPendingLine: (marker: string): string =>
    `${marker}\n## Pull Request\n\n- En attente (créée automatiquement lorsque toutes les sous-issues atteignent \`Release\`)`,
  waitReasonLabels: {
    human_decision_required: "Décision humaine requise",
    gate_rejected: "Rejeté par le gate",
    review_limit_exceeded: "Limite d'itérations de revue dépassée",
    execution_error: "Erreur d'exécution",
    release_hold: "Release suspendue",
  },
  waitEscalationComment: (reason: string): string =>
    `⚠️ **Déplacé vers \`Wait\` car une décision humaine est requise**\n\n${reason}`,
  noOverview: "(aucun aperçu)",
  noSubIssues: "(aucune sous-issue)",
  parentProjectBaseBranchNote: (
    parentIssueNumber: number | string,
    baseBranch: string,
  ): string =>
    `> 🔀 Cette PR cible la branche d'intégration du Project parent #${parentIssueNumber} (base : \`${baseBranch}\`).`,
  allowedRiskCellSeparator: ", ",
  noAllowedRiskCells: "aucune (toutes nécessitent une décision humaine)",
  gate1HumanDecisionLabelReason: (label: string): string =>
    `Une intervention humaine est requise car le label \`${label}\` est attaché.`,
  gate1RiskOutsideAllowedMatrixReason: (allowedCells: string): string =>
    `Le niveau de risque (Impact × Severity) est hors de la matrice autorisée pour l'implémentation autonome par l'IA ; une intervention humaine est requise (autorisé : ${allowedCells}).`,
  gate2VerdictEligibleHeader: (impact: string, severity: string): string =>
    `✅ **Porte de revue IA : éligible à la publication automatique (\`Impact: ${impact}\` / \`Severity: ${severity}\`)**`,
  gate2VerdictWaitHeader: (impact: string, severity: string): string =>
    `🛑 **Porte de revue IA : escaladé vers Wait (\`Impact: ${impact}\` / \`Severity: ${severity}\`)**`,
  gate2NextStepEligible:
    "Dès qu'un relecteur humain **approuve** cette PR, elle passera automatiquement dans la colonne `Release` pour la fusion et la vérification de publication.",
  gate2NextStepWait:
    "Le statut Kanban a été déplacé vers **`Wait`** car les seuils de risque ont été dépassés ou l'alignement avec la spécification doit être vérifié.",
  humanCommentHeading: (
    index: number | string,
    author: string,
    createdAt?: string | null,
  ): string =>
    `### Commentaire ${index} : @${author}${createdAt ? ` (${createdAt})` : ""}`,
  commentTruncatedSuffix: "...(tronqué en raison de la longueur)",
  noSupplementalComments: "(aucun commentaire complémentaire)",
  omittedOlderCommentsNotice: (count: number | string): string =>
    `*(${count} commentaire(s) plus ancien(s) omis en raison de la limite de caractères)*`,
  revisionReviewWord: "revue",
  revisionSummaryIntro: (
    mention: string,
    reviewRef: string,
    iteration: number | string,
    maxIterations: number | string,
  ): string =>
    `🔧 ${mention}Retours de ${reviewRef} pris en compte (tour ${iteration}/${maxIterations}).`,
  revisionResumedFromWaitNote:
    "⏯️ Pris en compte après la reprise depuis `Wait` sur instruction humaine (`status:ready`).",
  revisionCommitLabel: (commitSha: string): string =>
    `**Commit** : ${commitSha}`,
  revisionSummaryHeading: "### Résumé des révisions",
  revisionSummaryFailed: "(échec de la génération du résumé)",
  revisionChangedFilesHeading: "### Fichiers modifiés",
  revisionSummaryTruncatedNotice:
    "\n\n…(tronqué en raison de la limite de caractères)",
  reviewOverallCommentHeading: (author: string): string =>
    `### Commentaire général de revue (@${author})`,
  reviewInlineCommentsHeading: "### Commentaires en ligne par fichier et ligne",
  reviewInlineItemHeading: (
    index: number | string,
    location: string,
    author: string,
  ): string => `#### Commentaire ${index} : \`${location}\` (@${author})`,
  revisionMaxIterationsExceededReason: (
    maxIterations: number | string,
    iteration: number | string,
  ): string =>
    `Limite de révisions automatiques (${maxIterations}) dépassée (tentative ${iteration}).`,
  revisionNoActionableFeedbackReason:
    "La demande de modification ne contient aucun retour exploitable.",
  autoRebaseDisabledWaitReason:
    "Escalade vers Wait car le rebase automatique est désactivé.",
  protectedPathConflictReason: (filePath: string): string =>
    `Conflit dans un chemin protégé (\`${filePath}\`).`,
  anthropicAuthMissingReason:
    "L'authentification Anthropic n'est pas configurée.",
  specBlankDecisionDefaultReason:
    "Des décisions de conception ou des clarifications d'exigences sont nécessaires pour finaliser la spécification.",
  specBlankIssueDecisionComment: (h, r, imp, sev): string =>
    `⚠️ **Décision humaine requise (Status : \`Backlog\`)** : le corps de l'Issue (titre uniquement) a été conservé tel quel, le statut est resté **\`Backlog\`** et le label \`${h}\` a été attaché.\n\n**Questions** : ${r}\n\n- Impact initial : **${imp}** / Severity initiale : **${sev}**`,
  specBannerDefaultReason:
    "Des décisions de conception sont nécessaires pour finaliser la spécification.",
  specHumanDecisionBanner: (_h, r): string =>
    `> ⚠️ **Une revue humaine est recommandée** : ${r}\n\n`,
  specAuthorNotesBlock: (n): string => `> **Notes de l'auteur** : ${n}\n\n`,
  defaultAcceptanceCriteriaLine: (tc, t): string =>
    `- [ ] \`${tc}\` et \`${t}\` passent sans erreur.`,
  defaultTestPlanLine: (t): string =>
    `- Exécuter \`${t}\` et vérifier que tous les tests passent.`,
  specInvestigationErrorComment: (h): string =>
    `⚠️ **Une erreur est survenue lors de la pré-investigation** : le statut est resté **\`Backlog\`** et le label \`${h}\` a été attaché.`,
  decomposeNeedsDecisionDefault:
    "Les exigences du Project impliquent des décisions de conception qui ont empêché de déterminer de manière unique un découpage sûr en sous-issues.",
  decomposeNeedsDecisionReason: (r, ai): string =>
    `${r}\n\nVeuillez compléter le corps de l'Issue ou les commentaires, puis réappliquer le label \`status:taskgroup\` (et \`${ai}\`).`,
  projectIntegrationBranchNote: (proj, def): string =>
    `Branche d'intégration : \`${proj}\` (base : \`${def}\`) — les PR des sous-issues cibleront cette branche.`,
  decomposeHumanTaskBanner: (ai): string =>
    `> ⚠️ **Tâche gérée par un humain (Status : \`Backlog\`)** : le label \`${ai}\` a été omis car cette tâche touche des chemins protégés ou dépasse les seuils de risque.\n\n`,
  decomposeParentProjectNote: (p, s, tot): string =>
    `> **Project parent** : #${p} (ordre recommandé : étape ${s}/${tot})\n\n`,
  humanHandledBadge: "👤 Humain",
  decomposedSubIssuesHeading: "## Sous-issues décomposées",
  decomposeCriticalPathHeading: "### Chemin critique",
  decomposeCriticalPathAdvisoryNote:
    "_Remarque : affichage indicatif uniquement. L'ordre de démarrage et les transitions de statut des sous-issues ne sont pas imposés._",
  decomposeCriticalPathLine: (path, steps): string =>
    `${path} (${steps} étape(s))`,
  decomposeDependsOnNote: (refs): string => ` / Dépend de : ${refs}`,
  decomposedCompleteComment: (cnt, note, sum, list): string =>
    `🗂️ **Décomposition des tâches du Project terminée (${cnt} sous-issue(s) créée(s))** :\n\n${note}\n\n${sum ? `${sum}\n\n` : ""}${list}`,
  decomposeUnregisteredRepoFallbackWarning: (step, repo): string =>
    `⚠️ Tâche ${step} : le dépôt cible \`${repo}\` n'est pas enregistré ; repli sur la création de la sous-issue dans ce dépôt.`,
  decomposeChildRepositoryRequirementBody: (
    parentRef,
    overview,
    acceptanceCriteria,
  ): string =>
    `## Aperçu\n\n${overview}\n\n## Issue parente\n\n${parentRef} (Voir le document d'intégration. Les spécifications détaillées seront rédigées par \`write-spec\` dans ce dépôt.)\n\n## Notes sur les critères d'acceptation\n\n${acceptanceCriteria}`,
  decomposePartialChildrenNote: (refs): string =>
    `\n\n> ℹ️ Sous-issues déjà créées : ${refs}`,
  decomposeErrorWaitReason: (log, partial): string =>
    `Une erreur est survenue lors de la décomposition des tâches du Project${log}.${partial}`,
  releaseDeploySuccessComment:
    "🚀 **Déploiement de la publication et vérification de santé (smoke) réussis** : **`Release`** atteint et cette Issue a été fermée comme terminée.",
  releaseDeployErrorWaitReason: (log): string =>
    `Un problème est survenu lors du déploiement de la publication ou de la vérification smoke${log}.`,
  discoveryDefaultFocusAreas: "Ensemble du dépôt (hors chemins protégés)",
  discoveryParentAccessDenied: (parent, child, code): string =>
    `La création d'une Issue d'amélioration depuis ${child} a été ignorée, car les Issues du dépôt parent ${parent} sont inaccessibles (${code}). Vérifiez que la GitHub App est installée sur le dépôt parent avec l'autorisation \`Issues: Read and write\`.`,
  discoveryParentChildUnregistered: (parent, child): string =>
    `La création d'une Issue d'amélioration depuis ${child} a été ignorée, car ${child} n'est pas enregistré dans \`repositories.children\` du dépôt parent ${parent}.`,
  discoveryParentConfigUnreadable: (parent, child): string =>
    `La création d'une Issue d'amélioration depuis ${child} a été ignorée, car la configuration du dépôt parent ${parent} n'a pas pu être lue.`,
  discoveryParentQuotaLimitItem: (name, limit, currentCount): string =>
    `\`${name}\` : limite ${limit} / actuel ${currentCount}`,
  discoveryParentQuotaReached: (parent, child, reachedLimitsSummary): string =>
    `La création d'une Issue d'amélioration depuis ${child} a été ignorée, car la limite d'Issues découvertes pour le dépôt parent ${parent} est atteinte (${reachedLimitsSummary}).`,
  noFeedbackBody: "(aucun contenu de retour)",
  noDiff: "(aucun diff)",
  noLinkedIssue: "(aucune Issue liée)",
  noLinkedIssueBody: "(aucun contenu d'Issue liée)",
  allQualityGatesPassed: "Toutes les portes de qualité ont été franchies",
  implementResumeReviewSection: (pr, fb, diff): string =>
    `## Retours de revue sur la PR existante #${pr} (reprise depuis Wait)\nPoursuite depuis la branche de la PR existante. Traitez tous les retours de revue ci-dessous.\n\n${fb}\n\n### Diff actuel de la PR\n\`\`\`diff\n${diff}\n\`\`\``,
  implementErrorWaitReason: (log): string =>
    `Un problème est survenu lors de l'implémentation autonome ou des portes de qualité${log}.`,
  qualityGateFailureDetail: (block, truncated): string =>
    `❌ **Une porte de qualité a échoué**. Détails de l'échec (extrait de fin) :${truncated ? "\n(La sortie était longue ; seule la fin est affichée.)" : ""}\n\n${block}`,
  gate2CiFailedWaitComment: (pr, detail): string =>
    `❌ **Échec de la Gate 2 (contrôle qualité CI de la PR #${pr}) — déplacé vers \`Wait\`** : une revue et une décision humaines sont requises.${formatCiFailureDetail(detail)}`,
  gate2DisabledEligibleComment: (pr): string =>
    `✅ **Porte de revue IA : éligible à la publication automatique (audit du diff et des risques de la Gate 2 ignoré par configuration)**\n\nLes contrôles qualité CI ont réussi et \`auto-release:eligible\` a été ajouté à la PR #${pr}.`,
  gate2SkipAiHardViolationReason:
    "Jugement IA ignoré en raison d'un verdict déterministe (violation de garde-fou strict confirmant `Wait`).",
  gate2SkipAiChecksDisabledReason:
    "Jugement IA ignoré en raison d'un verdict déterministe (`gate2.checkRiskMatrix` et `gate2.checkSpecAlignment` sont tous deux désactivés).",
  gate2RiskMatrixDisallowedReason: (impact, severity, allowedCells): string =>
    `\`${impact} × ${severity}\` n'est pas autorisé par gate2.riskMatrix (autorisé : ${allowedCells}).`,
  gate2SpecAlignmentDisallowedReason:
    "Jugé non conforme à la spécification (`spec_aligned: false`) par gate2.checkSpecAlignment.",
  gate3ReasonOk: "Toutes les conditions du Gate 3 sont remplies.",
  gate3ReasonDisabled: "La fusion automatique du Gate 3 est désactivée.",
  gate3ReasonMissingAiLabel: "Le label `AI` est absent.",
  gate3ReasonMissingEligibleLabel:
    "Le label `auto-release:eligible` est absent.",
  gate3ReasonBlockedLabel: "Un label bloquant est attribué.",
  gate3ReasonWaitLabel: "Le label `Wait` est attribué.",
  gate3ReasonMissingRiskLabels:
    "Les labels de risque (Impact / Severity) sont absents.",
  gate3ReasonRiskNotAllowed:
    "Le risque n'est pas autorisé par la matrice de risques.",
  gate3ReasonTooManyFiles: "Le nombre de fichiers modifiés dépasse la limite.",
  gate3ReasonTooManyLines: "Le nombre de lignes modifiées dépasse la limite.",
  gate3ReasonProtectedPathChanged: "Un chemin protégé a été modifié.",
  gate3ReasonCiNotSuccess: "La CI n'a pas réussi.",
  gate3ReasonNotMergeable: "La PR n'est pas fusionnable.",
  gate3ReasonDirty: "La PR est en conflit avec la branche de base.",
  gate3ReasonUnresolvedReviewComments:
    "Des commentaires de revue non résolus subsistent.",
  gate3ReasonReleaseCandidatePr:
    "Les PR candidates à la release (feature/tag-*) ne sont jamais fusionnées automatiquement.",
  gate3ReasonParentProjectPr:
    "Il s'agit d'une PR d'intégration d'un Project parent.",
  gate3ReasonProjectChildPr:
    "Les PR enfants d'un Project (vers la branche d'intégration) sont exclues de la fusion automatique.",
  gate3MergedComment: (pr): string =>
    `✅ **Gate 3 : la PR #${pr} a été fusionnée automatiquement.**`,
  gate3NotAllowedComment: (pr, reason): string =>
    `⏸️ **Gate 3 : la PR #${pr} n'a pas été fusionnée automatiquement** (${reason})\n\nEn attente de l'Approve et de la fusion par un humain.`,
  reviseHoldWaitReason: (pr, r): string =>
    `Révision automatique de la PR #${pr} suspendue : ${r}`,
  revisePushedComment: (pr, it, mx): string =>
    `🔄 **Corrections de revue poussées sur la PR #${pr} (tour ${it}/${mx})** : statut remis à \`InReview\` pour un nouvel audit.`,
  reviseErrorWaitReason: (pr, log): string =>
    `Un problème est survenu lors de la révision de la PR #${pr}${log}.`,
  promoteHoldWaitReason: (pr, r, log): string =>
    `Fusion automatique de la PR #${pr} suspendue : ${r}${log ? `\n${log.trim()}` : ""}`,
  promoteDirectMergeFailedNoRebaseReason:
    "La fusion directe a échoué et le rebase automatique est désactivé.",
  promoteApprovedShaStaleComment: (pr, sha): string =>
    `⏸️ **PR #${pr}**: Auto-merge was skipped because new commits were pushed after the approved commit (\`${sha}\`). Please re-approve the latest commit.`,
  promoteAutoRebaseMergedComment: (pr, base): string =>
    `🔄 **La PR #${pr} a été automatiquement rebasée sur la dernière \`${base}\`, a franchi les portes de qualité et la re-vérification des garde-fous, puis a été fusionnée automatiquement**.`,
  advanceIntegrationPrOpenedComment: (prRef, head, base): string =>
    `🔀 **PR d'intégration créée** : toutes les sous-issues ayant atteint \`Release\`, la PR d'intégration ${prRef} (\`${head}\` → \`${base}\`) a été ouverte. Après revue et fusion humaines, cette Issue Project sera automatiquement fermée et déplacée vers \`Done\`.`,
  decisionRiskElevatedComment: (changes, detail): string =>
    `⬆️ **Labels de risque relevés selon l'estimation du modèle de décision** (${changes})${detail ? `\n\n${detail}` : ""}`,
};
