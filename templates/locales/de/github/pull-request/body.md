## Issue
Refs #{{ISSUE_NUMBER}}{{BASE_BRANCH_NOTE}}

## Zusammenfassung
Dieser Pull Request wurde von Claude Code als KI-geeignete Aufgabe automatisch implementiert.

## Review- & Auto-Release-Ablauf (`InReview` → `Release`)
1. Das **KI-Review-Gate (Gate 2)** bewertet den tatsächlichen Diff erneut (geschützte Pfade, Limits für geänderte Dateien/Zeilen, Prüfung auf gelöschte Tests und Spezifikationskonformität), veröffentlicht den Prüfbericht im verknüpften Issue (#{{ISSUE_NUMBER}}) und fügt diesem PR `auto-release:eligible` hinzu (oder verschiebt die Aufgabe nach `Wait`, wenn eine menschliche Beurteilung erforderlich ist).
2. Prüfen Sie die Checkliste der Akzeptanzkriterien und den Gate-2-Prüfbericht im verknüpften Issue (#{{ISSUE_NUMBER}}) zusammen mit dem Diff dieses PRs. Nach der **Genehmigung (Approve)** wird ein PR mit `auto-release:eligible` automatisch per Squash gemergt und als **`Release`** geschlossen, sobald Deployment und Smoke-Verifizierung bestanden sind (gehört er zu einem übergeordneten `Project`-Issue, wird ein Integrations-PR geöffnet, sobald alle Sub-Issues `Release` erreichen, und das übergeordnete `Project` wechselt nach **`Done`**, wenn dieser Integrations-PR gemergt wird).
