---
name: "📋 Spécification de tâche (spécification manuelle)"
about: "Créer une Issue avec l'aperçu, les fichiers ciblés, la liste des critères d'acceptation et le plan de test (choisissez Blank issue pour laisser l'IA investiguer à partir du titre seul)"
title: ""
labels: []
assignees: []
---

<!-- ai-spec-generated -->
| Impact initial | Severity initiale | Prochaine action (humain) |
| :---: | :---: | :--- |
| **Low** | **Low** | Relisez et modifiez la spécification, puis ajoutez les labels **`AI`** et **`status:ready`** pour une implémentation autonome par l'IA (omettez `AI` si un humain l'implémente) |

## 1. Aperçu
<!-- Décrivez le comportement actuel, le problème et l'objectif de cette Issue -->


## 2. Investigation et fichiers candidats
### Code associé et notes
- `path/to/target.ts`
  - Comportement actuel / points d'attention :

### Fichiers candidats à modifier
- `path/to/file.ts` (résumé des modifications prévues)

## 3. Critères d'acceptation
<!-- Lors de la transition InProgress -> InReview, l'IA vérifie chaque élément par rapport au diff et aux résultats des portes de qualité, et coche les éléments satisfaits -->
- [ ] **Cas A / Exigence 1**
  - Entrée / condition :
  - Comportement attendu :
- [ ] **Cas B / Exigence 2**
  - Entrée / condition :
  - Comportement attendu :
- [ ] Ne pas modifier ni supprimer les cas de test existants.
- [ ] Toutes les portes de qualité définies dans `commands` (`lint` / `typecheck` / `build` / `test`) passent sans erreur.

## 4. Plan de test
- Lister les commandes de test à exécuter et les points de vérification.

## 5. Justification du risque initial
- Estimation des fichiers et lignes modifiés (dans les limites de 25 fichiers / 500 lignes) :
- Confirmation que les chemins protégés (`protectedGlobs`) ne sont pas touchés :
- Justification de `Impact` / `Severity` :
