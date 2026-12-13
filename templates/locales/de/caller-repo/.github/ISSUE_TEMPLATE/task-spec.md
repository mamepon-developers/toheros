---
name: "📋 Aufgabenspezifikation (manuelle Spezifikation)"
about: "Issue mit Überblick, Zieldateien, Checkliste der Akzeptanzkriterien und Testplan erstellen (wählen Sie „Blank issue“, damit die KI nur anhand des Titels untersucht)"
title: ""
labels: []
assignees: []
---

<!-- ai-spec-generated -->
| Initialer Impact | Initiale Severity | Nächste Aktion (Mensch) |
| :---: | :---: | :--- |
| **Low** | **Low** | Prüfen und bearbeiten Sie die Spezifikation und setzen Sie für die autonome KI-Implementierung die beiden Labels **`AI`** und **`status:ready`** (lassen Sie `AI` weg, wenn ein Mensch implementiert) |

## 1. Überblick
<!-- Beschreiben Sie das aktuelle Verhalten, die Problemstellung und das Ziel dieses Issues -->


## 2. Untersuchung & Kandidatendateien
### Zugehöriger Code & Hinweise
- `path/to/target.ts`
  - Aktuelles Verhalten / Einschränkungen:

### Kandidatendateien für Änderungen
- `path/to/file.ts` (Zusammenfassung der geplanten Änderungen)

## 3. Akzeptanzkriterien
<!-- Beim Übergang InProgress -> InReview prüft die KI jeden Punkt anhand des Diffs und der Quality-Gate-Ergebnisse und hakt erfüllte Punkte ab -->
- [ ] **Fall A / Anforderung 1**
  - Eingabe / Bedingung:
  - Erwartetes Verhalten:
- [ ] **Fall B / Anforderung 2**
  - Eingabe / Bedingung:
  - Erwartetes Verhalten:
- [ ] Bestehende Testfälle nicht ändern oder löschen.
- [ ] Alle in `commands` definierten Quality Gates (`lint` / `typecheck` / `build` / `test`) laufen fehlerfrei durch.

## 4. Testplan
- Auszuführende Testbefehle und Prüfpunkte auflisten.

## 5. Begründung der initialen Risikobewertung
- Geschätzte Anzahl geänderter Dateien und Zeilen (innerhalb der Limits von 25 Dateien / 500 Zeilen):
- Bestätigung, dass geschützte Pfade (`protectedGlobs`) unberührt bleiben:
- Begründung für `Impact` / `Severity`:
