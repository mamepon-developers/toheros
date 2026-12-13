import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  COREPACK_NPM_PACKAGE,
  SHELL_RUN_ERROR_TAIL_MAX_BYTES,
} from "../core/entities/constants/index.ts";
import {
  extractProtectedPathFailureReason,
  formatQualityGateFailure,
  QUALITY_GATE_DETAIL_MAX_CHARS,
  ShellExecutor,
} from "../core/entities/utility/index.ts";
import {
  buildPackageManagerSetupCommands,
  normalizeConfig,
  runQualityGates,
  setupPackageManagerAndDeps,
  usesCorepackPackageManager,
} from "./helpers/di-policy-adapters.ts";

describe("shell-runner package manager & quality gate helpers", () => {
  it("usesCorepackPackageManager enables Corepack for pnpm/yarn and skips npm or empty", () => {
    assert.equal(usesCorepackPackageManager("pnpm@10.11.0"), true);
    assert.equal(usesCorepackPackageManager("pnpm"), true);
    assert.equal(usesCorepackPackageManager("yarn@4.5.0"), true);
    assert.equal(usesCorepackPackageManager("npm"), false);
    assert.equal(usesCorepackPackageManager("npm@10.9.0"), false);
    assert.equal(usesCorepackPackageManager(" NPM@11.0.0 "), false);
    assert.equal(usesCorepackPackageManager(""), false);
    assert.equal(usesCorepackPackageManager(undefined), false);
    for (const nonNode of ["uv", "poetry", "pip", "cargo", "go", "none"]) {
      assert.equal(usesCorepackPackageManager(nonNode), false, nonNode);
    }
  });

  it("buildPackageManagerSetupCommands runs commands.setup without Corepack when packageManager is empty or non-Node", () => {
    const pyConfig = normalizeConfig({
      packageManager: "",
      commands: {
        setup: "curl -LsSf https://astral.sh/uv/install.sh | sh",
        install: "uv sync --frozen",
      },
    });
    assert.deepEqual(buildPackageManagerSetupCommands(pyConfig), [
      "curl -LsSf https://astral.sh/uv/install.sh | sh",
      "uv sync --frozen",
    ]);

    const setupOnly = normalizeConfig({
      packageManager: "go",
      commands: {
        setup:
          "go install github.com/golangci/golangci-lint/cmd/golangci-lint@v1.64.8",
        install: "",
      },
    });
    assert.deepEqual(buildPackageManagerSetupCommands(setupOnly), [
      "go install github.com/golangci/golangci-lint/cmd/golangci-lint@v1.64.8",
    ]);
  });

  it("buildPackageManagerSetupCommands includes Corepack activation for pnpm", () => {
    const config = normalizeConfig({
      packageManager: "pnpm@10.11.0",
      commands: { install: "pnpm install --frozen-lockfile" },
    });
    assert.deepEqual(buildPackageManagerSetupCommands(config), [
      `npm install -g ${COREPACK_NPM_PACKAGE}`,
      "corepack enable",
      'corepack prepare "pnpm@10.11.0" --activate',
      "pnpm install --frozen-lockfile",
    ]);
  });

  it("buildPackageManagerSetupCommands skips Corepack when packageManager is npm", () => {
    const config = normalizeConfig({
      packageManager: "npm",
      commands: { install: "npm install" },
    });
    assert.deepEqual(buildPackageManagerSetupCommands(config), ["npm install"]);
  });

  it("setupPackageManagerAndDeps executes commands with COREPACK_ENABLE_DOWNLOAD_PROMPT=0", () => {
    const executed: Array<{ command: string; promptEnv?: string }> = [];
    const config = normalizeConfig({
      packageManager: "npm",
      commands: { install: "npm ci" },
    });

    setupPackageManagerAndDeps(config, (command, options) => {
      executed.push({
        command,
        promptEnv: options?.env?.COREPACK_ENABLE_DOWNLOAD_PROMPT,
      });
    });

    assert.deepEqual(executed, [{ command: "npm ci", promptEnv: "0" }]);
  });

  it("runQualityGates skips empty gate commands and runs configured ones in order", () => {
    const executed: string[] = [];
    const config = normalizeConfig({
      commands: {
        lint: "",
        typecheck: "npm run typecheck",
        build: "",
        test: "npm test",
      },
    });

    runQualityGates(config, (command) => {
      executed.push(command);
    });

    assert.deepEqual(executed, ["npm run typecheck", "npm test"]);
  });
});

describe("ShellExecutor defaultRun tee output tail capture & failure formatting (#585)", () => {
  it("succeeds without throwing on exit 0 (including trailing shell comments)", () => {
    const shell = new ShellExecutor();
    assert.equal(shell.run("echo 'ok line' # trailing comment"), undefined);
  });

  it("capture trims by default and preserves trailing whitespace/newlines when trim=false", () => {
    const shell = new ShellExecutor();
    assert.equal(shell.capture("printf ' line1\\n \\n'"), "line1");
    assert.equal(
      shell.capture("printf ' line1\\n \\n'", { trim: false }),
      " line1\n \n",
    );
  });

  it("includes both exit status and stdout/stderr tail in Error message on failure", () => {
    const shell = new ShellExecutor();
    assert.throws(
      () =>
        shell.run("echo 'check start' && echo 'lint error: foo' >&2 && exit 1"),
      (err: unknown) => {
        assert.ok(err instanceof Error);
        assert.match(err.message, /Command failed \(exit 1\):/);
        assert.match(err.message, /check start/);
        assert.match(err.message, /lint error: foo/);
        return true;
      },
    );
  });

  it("omits output tail section when failing command produces no output", () => {
    const shell = new ShellExecutor();
    assert.throws(
      () => shell.run("exit 3"),
      (err: unknown) => {
        assert.ok(err instanceof Error);
        assert.equal(err.message, "Command failed (exit 3): exit 3");
        return true;
      },
    );
  });

  it("truncates huge output to SHELL_RUN_ERROR_TAIL_MAX_BYTES from the tail without broken UTF-8", () => {
    const shell = new ShellExecutor();
    const lineBytes = Buffer.byteLength("あいうえお\n", "utf8");
    const repeatCount = Math.ceil(
      (SHELL_RUN_ERROR_TAIL_MAX_BYTES * 2) / lineBytes,
    );
    const cmd = `node -e 'const fs = require("node:fs"); fs.writeSync(1, "HE" + "AD_MARK\\n" + "あいうえお\\n".repeat(${repeatCount}) + "TA" + "IL_MARK\\n"); process.exit(2);'`;
    assert.throws(
      () => shell.run(cmd),
      (err: unknown) => {
        assert.ok(err instanceof Error);
        assert.match(err.message, /Command failed \(exit 2\):/);
        assert.ok(err.message.includes("TAIL_MARK"));
        assert.equal(err.message.includes("HEAD_MARK"), false);
        assert.equal(err.message.includes("\uFFFD"), false);
        assert.ok(
          Buffer.byteLength(err.message, "utf8") <=
            SHELL_RUN_ERROR_TAIL_MAX_BYTES + 512,
        );
        return true;
      },
    );
  });

  it("formatQualityGateFailure truncates from tail and expands backtick fence safely", () => {
    const raw = `EARLY_${"a".repeat(QUALITY_GATE_DETAIL_MAX_CHARS)}_\`\`\`nested\`\`\`_END`;
    const formatted = formatQualityGateFailure(new Error(raw));
    assert.equal(formatted.truncated, true);
    assert.equal(formatted.block.includes("EARLY_"), false);
    assert.ok(formatted.block.includes("```nested```_END"));
    assert.ok(formatted.block.startsWith("````text\n"));
    assert.ok(formatted.block.endsWith("\n````"));
  });

  it("extractProtectedPathFailureReason identifies protected-path errors only", () => {
    assert.equal(
      extractProtectedPathFailureReason(
        new Error(
          "Refusing to push changes to protected paths: core/entities/utility/ShellExecutor.ts",
        ),
      ),
      "Refusing to push changes to protected paths: core/entities/utility/ShellExecutor.ts",
    );
    assert.match(
      extractProtectedPathFailureReason(
        new Error(
          "Protected path modified: core/entities/utility/ShellExecutor.ts (matched: core/entities/utility/ShellExecutor.ts)",
        ),
      ) ?? "",
      /Protected path modified: core\/entities\/utility\/ShellExecutor\.ts/,
    );
    assert.equal(
      extractProtectedPathFailureReason(
        new Error("Command failed (exit 1): x"),
      ),
      null,
    );
  });
});
