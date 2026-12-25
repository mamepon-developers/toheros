import { formatCiFailureDetail } from "../ciFailureDetail.ts";
import type {
  MessageCatalog,
  MetaPathMessageCatalog,
} from "../MessageCatalog.ts";

export const deMetaPathMessages: MetaPathMessageCatalog = {
  metaPathNoticeHeading:
    "### ⚠️ Meta-Path-Änderungen erkannt (menschliches Review erforderlich)",
  metaPathNoticeBody: (ruleLabel, discussionLabel, aiLabel): string =>
    `Es wurden Änderungen erkannt, die auf ${ruleLabel} zutreffen. Dieser Pull Request bleibt als **Draft** bestehen; das Label \`${discussionLabel}\` wurde gesetzt und das Label \`${aiLabel}\` entfernt. Automatisches Mergen und automatische Verarbeitung bleiben bis zum menschlichen Review und zur Freigabe pausiert.`,
  metaPathNoticePathsHeading: "**Betroffene Pfade & Verstoßdetails**:",
  metaPathDraftWaitIntro: (
    ruleLabel,
    pullRequestNumber,
    discussionLabel,
  ): string =>
    `Meta-Path-Änderungen (${ruleLabel}) in Gate 2 erkannt; Draft PR #${pullRequestNumber} erstellt/umgewandelt, \`${discussionLabel}\` gesetzt und nach \`Wait\` verschoben.`,
  metaPathMatchedPathsHeading: "**Betroffene Pfade**:",
  metaPathBlockedExecutionPathsReason:
    "Branch-Push und Erstellung des Pull Requests wurden übersprungen, da die Änderungen CI-/Build-Ausführungsdefinitionsdateien umfassen; nach `Wait` verschoben.",
  metaPathSecretDetectedReason:
    "Branch-Push und Erstellung des Pull Requests wurden übersprungen, da in hinzugefügten Zeilen potenzielles Geheimnismaterial (Private-Key-Header oder Token-Muster) erkannt wurde (Werte ausgelassen).",
  metaPathPushFailedReason:
    "Push des Branches mit Meta-Path-Änderungen fehlgeschlagen (unzureichende Token-Berechtigungen oder Branch-Schutz); Erstellung des Pull Requests übersprungen und nach `Wait` verschoben.",
  metaPathEmptyThinkDiffReason:
    "Die Think-Phase wurde erreicht, es wurden jedoch keine Codeänderungen (leerer Diff) erzeugt; Erstellung des Pull Requests übersprungen und nach `Wait` verschoben.",
  metaPathDecideStoppedHeader:
    "**In der Decide-Phase angehalten** (nachfolgende Implementierung und Erstellung des Pull Requests wurden übersprungen).",
  agentConfigDiffToolBlockedReason:
    "Unterschiede in Claude-Code-Konfigurations- oder Anweisungsdateien (`.claude/**`, `CLAUDE.md`, `.mcp.json`) gegenüber dem Basis-Branch oder im Arbeitsbaum erkannt; KI-Ausführung mit Tools zur Verhinderung von Hook-Ausführung oder Prompt-Injection übersprungen und nach `Wait` verschoben.",
  agentConfigInspectionFailedReason:
    "Unterschiede in Claude-Code-Konfigurations- oder Anweisungsdateien (`.claude/**`, `CLAUDE.md`, `.mcp.json`) gegenüber dem Basis-Branch konnten nicht geprüft werden; KI-Ausführung mit Tools sicherheitshalber (fail-closed) übersprungen und nach `Wait` verschoben.",
};

export const deMessages: MessageCatalog = {
  ...deMetaPathMessages,
  none: "(keine)",
  noBody: "(kein Inhalt)",
  unlimited: "unbegrenzt",
  noInvestigation: "(keine Untersuchungsnotizen)",
  runLogSuffix: (url?: string | null): string => {
    const trimmed = typeof url === "string" ? url.trim() : "";
    return trimmed ? ` (Ausführungsprotokoll: ${trimmed})` : "";
  },
  detectedHardViolationsHeader: "**Erkannte harte Guardrail-Verstöße**:",
  projectIntegrationPrCreatedLine: (prRef: string, marker: string): string =>
    `${marker}\n## Pull Request\n\n- ${prRef}`,
  projectIntegrationPrPendingLine: (marker: string): string =>
    `${marker}\n## Pull Request\n\n- Ausstehend (wird automatisch erstellt, sobald alle Sub-Issues \`Release\` erreichen)`,
  waitReasonLabels: {
    human_decision_required: "Menschliche Entscheidung erforderlich",
    gate_rejected: "Vom Gate abgelehnt",
    review_limit_exceeded: "Review-Iterationslimit überschritten",
    execution_error: "Ausführungsfehler",
    release_hold: "Release zurückgestellt",
  },
  waitEscalationComment: (reason: string): string =>
    `⚠️ **Nach \`Wait\` verschoben, da eine menschliche Entscheidung erforderlich ist**\n\n${reason}`,
  noOverview: "(kein Überblick)",
  noSubIssues: "(keine Sub-Issues)",
  parentProjectBaseBranchNote: (
    parentIssueNumber: number | string,
    baseBranch: string,
  ): string =>
    `> 🔀 Dieser PR zielt auf den Integrations-Branch des übergeordneten Projects #${parentIssueNumber} (Basis: \`${baseBranch}\`).`,
  allowedRiskCellSeparator: ", ",
  noAllowedRiskCells: "keine (alle erfordern eine menschliche Entscheidung)",
  gate1HumanDecisionLabelReason: (label: string): string =>
    `Menschliches Handeln ist erforderlich, da das Label \`${label}\` gesetzt ist.`,
  gate1RiskOutsideAllowedMatrixReason: (allowedCells: string): string =>
    `Die Risikostufe (Impact × Severity) liegt außerhalb der für die autonome KI-Implementierung erlaubten Matrix; menschliches Handeln ist erforderlich (erlaubt: ${allowedCells}).`,
  gate2VerdictEligibleHeader: (impact: string, severity: string): string =>
    `✅ **KI-Review-Gate: Für Auto-Release geeignet (\`Impact: ${impact}\` / \`Severity: ${severity}\`)**`,
  gate2VerdictWaitHeader: (impact: string, severity: string): string =>
    `🛑 **KI-Review-Gate: Nach Wait eskaliert (\`Impact: ${impact}\` / \`Severity: ${severity}\`)**`,
  gate2NextStepEligible:
    "Sobald ein menschlicher Reviewer diesen PR **genehmigt (Approve)**, wird er automatisch in die Spalte `Release` verschoben, um gemergt und das Release verifiziert zu werden.",
  gate2NextStepWait:
    "Der Kanban-Status wurde auf **`Wait`** gesetzt, da Risikoschwellen überschritten wurden oder die Spezifikationskonformität geprüft werden muss.",
  humanCommentHeading: (
    index: number | string,
    author: string,
    createdAt?: string | null,
  ): string =>
    `### Kommentar ${index}: @${author}${createdAt ? ` (${createdAt})` : ""}`,
  commentTruncatedSuffix: "...(wegen der Länge gekürzt)",
  noSupplementalComments: "(keine ergänzenden Kommentare)",
  omittedOlderCommentsNotice: (count: number | string): string =>
    `*(${count} ältere(r) Kommentar(e) wegen der Zeichenbegrenzung ausgelassen)*`,
  revisionReviewWord: "Review",
  revisionSummaryIntro: (
    mention: string,
    reviewRef: string,
    iteration: number | string,
    maxIterations: number | string,
  ): string =>
    `🔧 ${mention}Feedback aus ${reviewRef} umgesetzt (Runde ${iteration}/${maxIterations}).`,
  revisionResumedFromWaitNote:
    "⏯️ Nach Wiederaufnahme aus `Wait` per menschlicher Anweisung (`status:ready`) umgesetzt.",
  revisionCommitLabel: (commitSha: string): string =>
    `**Commit**: ${commitSha}`,
  revisionSummaryHeading: "### Zusammenfassung der Überarbeitung",
  revisionSummaryFailed: "(Zusammenfassung konnte nicht erstellt werden)",
  revisionChangedFilesHeading: "### Geänderte Dateien",
  revisionSummaryTruncatedNotice: "\n\n…(wegen der Zeichenbegrenzung gekürzt)",
  reviewOverallCommentHeading: (author: string): string =>
    `### Gesamter Review-Kommentar (@${author})`,
  reviewInlineCommentsHeading: "### Inline-Kommentare zu Dateien und Zeilen",
  reviewInlineItemHeading: (
    index: number | string,
    location: string,
    author: string,
  ): string => `#### Kommentar ${index}: \`${location}\` (@${author})`,
  revisionMaxIterationsExceededReason: (
    maxIterations: number | string,
    iteration: number | string,
  ): string =>
    `Limit für automatische Überarbeitungen (${maxIterations}) überschritten (Versuch ${iteration}).`,
  revisionNoActionableFeedbackReason:
    "Die Änderungsanforderung enthält kein umsetzbares Feedback.",
  autoRebaseDisabledWaitReason:
    "Eskalation nach Wait, da der automatische Rebase deaktiviert ist.",
  protectedPathConflictReason: (filePath: string): string =>
    `Konflikt in einem geschützten Pfad (\`${filePath}\`).`,
  anthropicAuthMissingReason:
    "Die Anthropic-Authentifizierung ist nicht konfiguriert.",
  specBlankDecisionDefaultReason:
    "Für die Fertigstellung der Spezifikation sind Designentscheidungen oder Klärungen der Anforderungen erforderlich.",
  specBlankIssueDecisionComment: (h, r, imp, sev): string =>
    `⚠️ **Menschliche Entscheidung erforderlich (Status: \`Backlog\`)**: Der nur aus dem Titel bestehende Issue-Inhalt wurde unverändert gelassen, der Status bleibt **\`Backlog\`** und das Label \`${h}\` wurde gesetzt.\n\n**Fragen**: ${r}\n\n- Initialer Impact: **${imp}** / Initiale Severity: **${sev}**`,
  specBannerDefaultReason:
    "Für die Fertigstellung der Spezifikation sind Designentscheidungen erforderlich.",
  specHumanDecisionBanner: (_h, r): string =>
    `> ⚠️ **Eine menschliche Prüfung wird empfohlen**: ${r}\n\n`,
  specAuthorNotesBlock: (n): string => `> **Hinweise des Autors**: ${n}\n\n`,
  defaultAcceptanceCriteriaLine: (tc, t): string =>
    `- [ ] \`${tc}\` und \`${t}\` laufen fehlerfrei durch.`,
  defaultTestPlanLine: (t): string =>
    `- \`${t}\` ausführen und bestätigen, dass alle Tests bestehen.`,
  specInvestigationErrorComment: (h): string =>
    `⚠️ **Bei der Voruntersuchung ist ein Fehler aufgetreten**: Der Status bleibt **\`Backlog\`** und das Label \`${h}\` wurde gesetzt.`,
  decomposeNeedsDecisionDefault:
    "Die Anforderungen des Projects enthalten Designentscheidungen, die eine eindeutige und sichere Aufteilung in Sub-Issues verhindert haben.",
  decomposeNeedsDecisionReason: (r, ai): string =>
    `${r}\n\nBitte ergänzen Sie Details im Issue-Inhalt oder in den Kommentaren und setzen Sie das Label \`status:taskgroup\` (und \`${ai}\`) erneut.`,
  projectIntegrationBranchNote: (proj, def): string =>
    `Integrations-Branch: \`${proj}\` (Basis: \`${def}\`) — PRs der Sub-Issues zielen auf diesen Branch.`,
  decomposeHumanTaskBanner: (ai): string =>
    `> ⚠️ **Von Menschen zu bearbeitende Aufgabe (Status: \`Backlog\`)**: Das Label \`${ai}\` wurde weggelassen, da diese Aufgabe geschützte Pfade betrifft oder Risikoschwellen überschreitet.\n\n`,
  decomposeParentProjectNote: (p, s, tot): string =>
    `> **Übergeordnetes Project**: #${p} (Empfohlene Reihenfolge: Schritt ${s}/${tot})\n\n`,
  humanHandledBadge: "👤 Mensch",
  decomposedSubIssuesHeading: "## Aufgeteilte Sub-Issues",
  decomposeCriticalPathHeading: "### Kritischer Pfad",
  decomposeCriticalPathAdvisoryNote:
    "_Hinweis: Nur zur Orientierung. Die Reihenfolge und Statusübergänge der Sub-Issues werden nicht erzwungen._",
  decomposeCriticalPathLine: (path, steps): string =>
    `${path} (${steps} Schritt(e))`,
  decomposeDependsOnNote: (refs): string => ` / Hängt ab von: ${refs}`,
  decomposedCompleteComment: (cnt, note, sum, list): string =>
    `🗂️ **Aufteilung der Project-Aufgaben abgeschlossen (${cnt} Sub-Issue(s) erstellt)**:\n\n${note}\n\n${sum ? `${sum}\n\n` : ""}${list}`,
  decomposeUnregisteredRepoFallbackWarning: (step, repo): string =>
    `⚠️ Aufgabe ${step}: Ziel-Repository \`${repo}\` ist nicht registriert; auf die Erstellung des Sub-Issues in diesem Repository zurückgefallen.`,
  decomposeChildRepositoryRequirementBody: (
    parentRef,
    overview,
    acceptanceCriteria,
  ): string =>
    `## Überblick\n\n${overview}\n\n## Übergeordnetes Issue\n\n${parentRef} (Siehe Integrationsdokument. Detaillierte Spezifikationen werden durch \`write-spec\` in diesem Repository erstellt.)\n\n## Hinweise zu Akzeptanzkriterien\n\n${acceptanceCriteria}`,
  decomposePartialChildrenNote: (refs): string =>
    `\n\n> ℹ️ Bereits erstellte Sub-Issues: ${refs}`,
  decomposeErrorWaitReason: (log, partial): string =>
    `Bei der Aufteilung der Project-Aufgaben ist ein Fehler aufgetreten${log}.${partial}`,
  releaseDeploySuccessComment:
    "🚀 **Release-Deployment und Smoke-Health-Check erfolgreich**: **`Release`** erreicht und dieses Issue als abgeschlossen geschlossen.",
  releaseDeployErrorWaitReason: (log): string =>
    `Beim Release-Deployment oder bei der Smoke-Verifizierung ist ein Problem aufgetreten${log}.`,
  discoveryDefaultFocusAreas:
    "Gesamtes Repository (ausgenommen geschützte Pfade)",
  discoveryParentAccessDenied: (parent, child, code): string =>
    `Das Erstellen eines Verbesserungs-Issues aus ${child} wurde übersprungen, da kein Zugriff auf die Issues im übergeordneten Repository ${parent} möglich war (${code}). Prüfen Sie, ob die GitHub App im übergeordneten Repository mit der Berechtigung \`Issues: Read and write\` installiert ist.`,
  discoveryParentChildUnregistered: (parent, child): string =>
    `Das Erstellen eines Verbesserungs-Issues aus ${child} wurde übersprungen, da ${child} nicht in \`repositories.children\` des übergeordneten Repositorys ${parent} registriert ist.`,
  discoveryParentConfigUnreadable: (parent, child): string =>
    `Das Erstellen eines Verbesserungs-Issues aus ${child} wurde übersprungen, da die Konfiguration des übergeordneten Repositorys ${parent} nicht gelesen werden konnte.`,
  discoveryParentQuotaLimitItem: (name, limit, currentCount): string =>
    `\`${name}\`: Limit ${limit} / aktuell ${currentCount}`,
  discoveryParentQuotaReached: (parent, child, reachedLimitsSummary): string =>
    `Das Erstellen eines Verbesserungs-Issues aus ${child} wurde übersprungen, da das Limit für erkannte Issues im übergeordneten Repository ${parent} erreicht wurde (${reachedLimitsSummary}).`,
  noFeedbackBody: "(kein Feedback-Inhalt)",
  noDiff: "(kein Diff)",
  noLinkedIssue: "(kein verknüpftes Issue)",
  noLinkedIssueBody: "(kein Inhalt des verknüpften Issues)",
  allQualityGatesPassed: "Alle Quality Gates bestanden",
  implementResumeReviewSection: (pr, fb, diff): string =>
    `## Review-Feedback zum bestehenden PR #${pr} (aus Wait wieder aufgenommen)\nDie Arbeit wird auf dem bestehenden PR-Branch fortgesetzt. Setzen Sie das gesamte untenstehende Review-Feedback um.\n\n${fb}\n\n### Aktueller PR-Diff\n\`\`\`diff\n${diff}\n\`\`\``,
  implementErrorWaitReason: (log): string =>
    `Bei der autonomen Implementierung oder den Quality Gates ist ein Problem aufgetreten${log}.`,
  qualityGateFailureDetail: (block, truncated): string =>
    `❌ **Ein Quality Gate ist fehlgeschlagen**. Fehlerdetails (Auszug vom Ende):${truncated ? "\n(Die Ausgabe war lang; nur das Ende wird angezeigt.)" : ""}\n\n${block}`,
  gate2CiFailedWaitComment: (pr, detail): string =>
    `❌ **Gate 2 (CI-Qualitätsprüfung für PR #${pr}) fehlgeschlagen — nach \`Wait\` verschoben**: Menschliche Prüfung und Entscheidung sind erforderlich.${formatCiFailureDetail(detail)}`,
  gate2DisabledEligibleComment: (pr): string =>
    `✅ **KI-Review-Gate: Für Auto-Release geeignet (Gate-2-Diff- und Risikoprüfung per Konfiguration übersprungen)**\n\nCI-Qualitätsprüfungen bestanden und \`auto-release:eligible\` zu PR #${pr} hinzugefügt.`,
  gate2SkipAiHardViolationReason:
    "KI-Bewertung aufgrund eines deterministischen Urteils übersprungen (harter Guardrail-Verstoß bestätigt `Wait`).",
  gate2SkipAiChecksDisabledReason:
    "KI-Bewertung aufgrund eines deterministischen Urteils übersprungen (`gate2.checkRiskMatrix` und `gate2.checkSpecAlignment` sind beide deaktiviert).",
  gate2RiskMatrixDisallowedReason: (impact, severity, allowedCells): string =>
    `\`${impact} × ${severity}\` ist laut gate2.riskMatrix nicht zulässig (zulässig: ${allowedCells}).`,
  gate2SpecAlignmentDisallowedReason:
    "Durch gate2.checkSpecAlignment als nicht spezifikationskonform (`spec_aligned: false`) eingestuft.",
  gate3ReasonOk: "Alle Gate-3-Bedingungen sind erfüllt.",
  gate3ReasonDisabled: "Das automatische Gate-3-Merging ist deaktiviert.",
  gate3ReasonMissingAiLabel: "Das Label `AI` fehlt.",
  gate3ReasonMissingEligibleLabel: "Das Label `auto-release:eligible` fehlt.",
  gate3ReasonBlockedLabel: "Ein blockierendes Label ist gesetzt.",
  gate3ReasonWaitLabel: "Das Label `Wait` ist gesetzt.",
  gate3ReasonMissingRiskLabels: "Risiko-Labels (Impact / Severity) fehlen.",
  gate3ReasonRiskNotAllowed: "Das Risiko ist laut Risikomatrix nicht zulässig.",
  gate3ReasonTooManyFiles:
    "Die Anzahl geänderter Dateien überschreitet das Limit.",
  gate3ReasonTooManyLines:
    "Die Anzahl geänderter Zeilen überschreitet das Limit.",
  gate3ReasonProtectedPathChanged: "Ein geschützter Pfad wurde geändert.",
  gate3ReasonCiNotSuccess: "CI war nicht erfolgreich.",
  gate3ReasonNotMergeable: "Der PR ist nicht mergebar.",
  gate3ReasonDirty: "Der PR hat Konflikte mit dem Basis-Branch.",
  gate3ReasonUnresolvedReviewComments:
    "Es gibt noch ungelöste Review-Kommentare.",
  gate3ReasonReleaseCandidatePr:
    "Release-Kandidaten-PRs (feature/tag-*) werden nie automatisch gemergt.",
  gate3ReasonParentProjectPr:
    "Dies ist ein Integrations-PR eines übergeordneten Projects.",
  gate3ReasonProjectChildPr:
    "Project-Kind-PRs (auf den Integrationsbranch) sind vom Auto-Merge ausgeschlossen.",
  gate3MergedComment: (pr): string =>
    `✅ **Gate 3: PR #${pr} wurde automatisch gemergt.**`,
  gate3NotAllowedComment: (pr, reason): string =>
    `⏸️ **Gate 3: PR #${pr} wurde nicht automatisch gemergt** (${reason})\n\nWartet auf Approve und Merge durch einen Menschen.`,
  reviseHoldWaitReason: (pr, r): string =>
    `Automatische Überarbeitung für PR #${pr} angehalten: ${r}`,
  revisePushedComment: (pr, it, mx): string =>
    `🔄 **PR #${pr} mit Review-Korrekturen gepusht (Runde ${it}/${mx})**: Status zur erneuten Prüfung auf \`InReview\` zurückgesetzt.`,
  reviseErrorWaitReason: (pr, log): string =>
    `Bei der Überarbeitung von PR #${pr} ist ein Problem aufgetreten${log}.`,
  promoteHoldWaitReason: (pr, r, log): string =>
    `Auto-Merge für PR #${pr} angehalten: ${r}${log ? `\n${log.trim()}` : ""}`,
  promoteDirectMergeFailedNoRebaseReason:
    "Der direkte Merge ist fehlgeschlagen und der automatische Rebase ist deaktiviert.",
  promoteApprovedShaStaleComment: (pr, sha): string =>
    `⏸️ **PR #${pr}**: Auto-merge was skipped because new commits were pushed after the approved commit (\`${sha}\`). Please re-approve the latest commit.`,
  promoteAutoRebaseMergedComment: (pr, base): string =>
    `🔄 **PR #${pr} wurde automatisch auf den neuesten Stand von \`${base}\` rebased, hat die Quality Gates und die erneute Guardrail-Prüfung bestanden und wurde automatisch gemergt**.`,
  advanceIntegrationPrOpenedComment: (prRef, head, base): string =>
    `🔀 **Integrations-PR erstellt**: Da alle Sub-Issues \`Release\` erreicht haben, wurde der Integrations-PR ${prRef} (\`${head}\` → \`${base}\`) geöffnet. Nach menschlichem Review und Merge wird dieses Project-Issue automatisch geschlossen und nach \`Done\` verschoben.`,
  decisionRiskElevatedComment: (changes, detail): string =>
    `⬆️ **Risiko-Labels anhand der Einschätzung des Entscheidungsmodells angehoben** (${changes})${detail ? `\n\n${detail}` : ""}`,
};
