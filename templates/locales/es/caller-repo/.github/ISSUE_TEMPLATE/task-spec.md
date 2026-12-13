---
name: "📋 Especificación de tarea (especificación manual)"
about: "Crea un Issue con resumen, archivos objetivo, lista de criterios de aceptación y plan de pruebas (elige Blank issue para que la IA investigue solo a partir del título)"
title: ""
labels: []
assignees: []
---

<!-- ai-spec-generated -->
| Impact inicial | Severity inicial | Siguiente acción (humano) |
| :---: | :---: | :--- |
| **Low** | **Low** | Revisa y edita la especificación y, para la implementación autónoma por IA, añade las etiquetas **`AI`** y **`status:ready`** (omite `AI` si la implementará un humano) |

## 1. Resumen
<!-- Describe el comportamiento actual, el problema y el objetivo de este Issue -->


## 2. Investigación y archivos candidatos
### Código relacionado y notas
- `path/to/target.ts`
  - Comportamiento actual / advertencias:

### Archivos candidatos a modificar
- `path/to/file.ts` (resumen de los cambios previstos)

## 3. Criterios de aceptación
<!-- Durante la transición InProgress -> InReview, la IA verifica cada elemento frente al diff y los resultados de las puertas de calidad, y marca los elementos que se cumplen -->
- [ ] **Caso A / Requisito 1**
  - Entrada / condición:
  - Comportamiento esperado:
- [ ] **Caso B / Requisito 2**
  - Entrada / condición:
  - Comportamiento esperado:
- [ ] No modificar ni eliminar los casos de prueba existentes.
- [ ] Todas las puertas de calidad definidas en `commands` (`lint` / `typecheck` / `build` / `test`) pasan sin errores.

## 4. Plan de pruebas
- Enumera los comandos de prueba que se ejecutarán y los puntos de verificación.

## 5. Justificación del riesgo inicial
- Archivos y líneas modificados estimados (dentro de los límites de 25 archivos / 500 líneas):
- Confirmación de que no se tocan las rutas protegidas (`protectedGlobs`):
- Justificación de `Impact` / `Severity`:
