## Issue
Refs #{{ISSUE_NUMBER}}{{BASE_BRANCH_NOTE}}

## Resumen
Este Pull Request fue implementado automáticamente por Claude Code como una tarea apta para IA.

## Flujo de revisión y Auto-Release (`InReview` → `Release`)
1. La **puerta de revisión de IA (Gate 2)** reevalúa el diff real (rutas protegidas, límites de archivos/líneas modificados, comprobación de eliminación de pruebas y alineación con la especificación), publica el informe de auditoría en el Issue vinculado (#{{ISSUE_NUMBER}}) y añade `auto-release:eligible` a este PR (o mueve la tarea a `Wait` si se requiere juicio humano).
2. Revisa la lista de criterios de aceptación y el informe de auditoría de Gate 2 en el Issue vinculado (#{{ISSUE_NUMBER}}) junto con el diff de este PR. Una vez **aprobado**, un PR con `auto-release:eligible` se fusiona automáticamente con squash y se cierra como **`Release`** tras superar el despliegue y la verificación smoke (si forma parte de un Issue `Project` padre, se abre un PR de integración cuando todos los sub-issues llegan a `Release`, y el `Project` padre pasa a **`Done`** cuando se fusiona ese PR de integración).
