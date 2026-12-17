#!/usr/bin/env node
import { ensureEngineTsconfig } from "../../core/entities/utility/Paths.ts";

ensureEngineTsconfig(import.meta.filename);
const { runWorkflowStage } = await import("../di.config.ts");
await runWorkflowStage("resolve-dispatch-scope");
