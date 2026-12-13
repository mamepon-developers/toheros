## Issue
Refs #{{ISSUE_NUMBER}}{{BASE_BRANCH_NOTE}}

## Résumé
Cette Pull Request a été implémentée automatiquement par Claude Code en tant que tâche éligible à l'IA.

## Flux de revue et de publication automatique (`InReview` → `Release`)
1. La **porte de revue IA (Gate 2)** réévalue le diff réel (chemins protégés, limites de fichiers/lignes modifiés, contrôle de suppression de tests et alignement avec la spécification), publie le rapport d'audit sur l'Issue liée (#{{ISSUE_NUMBER}}) et ajoute `auto-release:eligible` à cette PR (ou déplace la tâche vers `Wait` si un jugement humain est requis).
2. Relisez la liste des critères d'acceptation et le rapport d'audit de la Gate 2 sur l'Issue liée (#{{ISSUE_NUMBER}}) ainsi que le diff de cette PR. Une fois **approuvée**, une PR `auto-release:eligible` est automatiquement fusionnée (squash) et clôturée en **`Release`** après la réussite du déploiement et de la vérification smoke (si elle fait partie d'une Issue `Project` parente, une PR d'intégration est ouverte lorsque toutes les sous-issues atteignent `Release`, et le `Project` parent passe à **`Done`** lorsque cette PR d'intégration est fusionnée).
