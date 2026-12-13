import assert from "node:assert/strict";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { ShellOptions } from "../core/entities/utility/index.ts";
import {
  buildSetupCommands,
  computeRetryDelayMs,
  ENGINE_ROOT,
  GitHubHttpClient,
  GitHubHttpError,
  isTransientGraphQLError,
  PROMPTS_DIR,
  ShellExecutor,
  shellQuote,
  TEMPLATES_DIR,
  TemplateRenderer,
} from "../core/entities/utility/index.ts";
import { TextVo } from "../core/entities/vo/index.ts";

const ROOT = join(import.meta.dirname, "..");

test("core/entities/utility does not depend on src/", () => {
  const dir = join(ROOT, "core", "entities", "utility");
  for (const file of readdirSync(dir))
    assert.doesNotMatch(
      readFileSync(join(dir, file), "utf8"),
      /from\s+["'][^"']*\/src\//,
      file,
    );
});

test("Paths resolve to the engine root, prompts and templates", () => {
  assert.deepEqual(
    [ENGINE_ROOT, PROMPTS_DIR, TEMPLATES_DIR],
    [ROOT, join(ROOT, "prompts"), join(ROOT, "templates")],
  );
  assert.equal(ENGINE_ROOT, ROOT);
  assert.ok(existsSync(join(PROMPTS_DIR, "implementer.md")));
});

test("TemplateRenderer renders strings single-pass and loads prompts / templates/github", () => {
  const r = new TemplateRenderer();
  assert.equal(
    r.renderTemplateString("{{A}}-{{B}}-{{C}}", {
      A: "{{B}}",
      B: "$&",
      C: null,
    }),
    "{{B}}-$&-",
  );
  assert.equal(r.renderTemplateString("{{MISSING}}"), "{{MISSING}}");
  assert.ok(
    r.renderPrompt("implementer.md").length > 0 &&
      r.renderMarkdownTemplate("github/pull-request/project-body.md").length >
        0,
  );
  for (const bad of ["../package.json", "/etc/passwd"])
    assert.throws(() => r.renderPrompt(bad), bad);
});

test("TemplateRenderer override uses repo templates and rejects path traversal", () => {
  const base = mkdtempSync(join(tmpdir(), "core-utility-"));
  try {
    const [builtin, repo] = [join(base, "builtin"), join(base, "repo")];
    mkdirSync(builtin);
    mkdirSync(join(repo, "docs"), { recursive: true });
    writeFileSync(join(builtin, "body.md"), "builtin {{N}}");
    writeFileSync(join(repo, "docs", "body.md"), "custom {{N}}");
    writeFileSync(join(base, "outside.md"), "outside {{N}}");
    symlinkSync(join(base, "outside.md"), join(repo, "link.md"));
    const r = new TemplateRenderer({ templatesDir: builtin });
    const render = (p: string | null) =>
      r.renderMarkdownTemplateWithOverride(
        "body.md",
        p,
        { N: 1 },
        { repoRoot: repo },
      );
    assert.equal(render("docs/body.md"), "custom 1");
    assert.equal(render(null), "builtin 1");
    for (const bad of [
      "../outside.md",
      join(base, "outside.md"),
      "link.md",
      "docs",
      "missing.md",
    ])
      assert.equal(render(bad), "builtin 1", bad);
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

const mockResponse = (
  status: number,
  body: unknown,
  headers: Record<string, string> = {},
): Response => new Response(JSON.stringify(body), { status, headers });

test("GitHubHttpClient retries 429 / 503 honoring Retry-After and sends auth headers", async () => {
  const queue = [
    mockResponse(429, {}, { "retry-after": "2" }),
    mockResponse(503, {}),
    mockResponse(200, { ok: 1 }),
  ];
  const [calls, sleeps]: [Array<{ url: string; init: RequestInit }>, number[]] =
    [[], []];
  const client = new GitHubHttpClient("tkn", {
    fetchFn: async (url, init) => {
      calls.push({ url: String(url), init: init ?? {} });
      return queue.shift() as Response;
    },
    sleepFn: async (ms) => {
      sleeps.push(ms);
    },
    randomFn: () => 0,
    baseDelayMs: 100,
    maxDelayMs: 10_000,
  });
  assert.deepEqual(await client.rest("/repos/o/r"), { ok: 1 });
  assert.deepEqual(
    [calls.length, calls[0].url],
    [3, "https://api.github.com/repos/o/r"],
  );
  assert.deepEqual(
    [(calls[0].init.headers as Record<string, string>).Authorization, sleeps],
    ["Bearer tkn", [2000, 200]],
  );
});

test("GitHubHttpClient gives up after maxRetries and does not retry 404", async () => {
  for (const [status, expectedCalls] of [
    [503, 3],
    [404, 1],
  ]) {
    let count = 0;
    const client = new GitHubHttpClient("t", {
      fetchFn: async () => {
        count++;
        return mockResponse(status, {});
      },
      sleepFn: async () => {},
      maxRetries: 2,
    });
    await assert.rejects(
      client.rest("/x"),
      (e: unknown) => e instanceof GitHubHttpError && e.status === status,
    );
    assert.equal(count, expectedCalls);
  }
  assert.throws(() => new GitHubHttpClient(""));
  assert.equal(
    computeRetryDelayMs(10, 1000, 15_000, null, () => 0),
    15_000,
  );
});

test("GitHubHttpClient graphql returns data, retries 502, and throws on errors", async () => {
  const queue = [
    mockResponse(502, {}),
    mockResponse(200, { data: { viewer: { login: "me" } } }),
    mockResponse(200, { errors: [{ message: "bad" }] }),
  ];
  const bodies: string[] = [];
  const client = new GitHubHttpClient("t", {
    fetchFn: async (_u, init) => {
      bodies.push(String(init?.body));
      return queue.shift() as Response;
    },
    sleepFn: async () => {},
  });
  assert.deepEqual(
    await client.graphql("query { viewer { login } }", { a: 1 }),
    { viewer: { login: "me" } },
  );
  assert.deepEqual(JSON.parse(bodies[0]), {
    query: "query { viewer { login } }",
    variables: { a: 1 },
  });
  await assert.rejects(client.graphql("q"), /bad/);
});

test("GitHubHttpClient retries transient GraphQL errors and refuses non-GitHub URLs", async () => {
  const queue = [
    mockResponse(200, { errors: [{ type: "RATE_LIMITED", message: "x" }] }),
    mockResponse(200, { data: { ok: 1 } }),
  ];
  let count = 0;
  const client = new GitHubHttpClient("t", {
    fetchFn: async () => {
      count++;
      return queue.shift() as Response;
    },
    sleepFn: async () => {},
  });
  assert.deepEqual([await client.graphql("q"), count], [{ ok: 1 }, 2]);
  assert.deepEqual(
    [
      isTransientGraphQLError([{ message: "secondary rate limit" }]),
      isTransientGraphQLError([{ type: "NOT_FOUND" }]),
    ],
    [true, false],
  );
  for (const bad of [
    "https://evil.example/x",
    "https://api.github.com.evil.example/x",
    "@evil.example/x",
  ])
    await assert.rejects(client.rest(bad), bad);
  queue.push(mockResponse(200, { ok: 2 }));
  assert.deepEqual(
    [await client.rest("https://api.github.com/user"), count],
    [{ ok: 2 }, 3],
  );
});

test("ShellExecutor builds setup commands and runs quality gates via injected runner", () => {
  assert.deepEqual(
    buildSetupCommands({
      packageManager: "npm",
      commands: { install: new TextVo("npm ci") },
    }),
    ["npm ci"],
  );
  assert.equal(
    buildSetupCommands({
      packageManager: "pnpm@10.11.0",
      commands: { install: new TextVo("") },
    }).length,
    3,
  );
  assert.deepEqual(
    buildSetupCommands({
      packageManager: "",
      commands: {
        setup: new TextVo("rustup component add clippy"),
        install: new TextVo("cargo fetch --locked"),
      },
    }),
    ["rustup component add clippy", "cargo fetch --locked"],
  );
  assert.deepEqual(
    buildSetupCommands({
      packageManager: "uv",
      commands: {
        setup: new TextVo("curl -LsSf https://astral.sh/uv/install.sh | sh"),
        install: new TextVo("uv sync --frozen"),
      },
    }),
    ["curl -LsSf https://astral.sh/uv/install.sh | sh", "uv sync --frozen"],
  );
  const ran: Array<{ cmd: string; options?: ShellOptions }> = [];
  const shell = new ShellExecutor({
    runFn: (cmd, options) => ran.push({ cmd, options }),
    captureFn: () => "",
  });
  shell.setupPackageManager({
    packageManager: "yarn@4",
    commands: { install: new TextVo("yarn install") },
  });
  assert.deepEqual(
    [
      ran.at(-1)?.cmd,
      ran.at(-1)?.options?.env?.COREPACK_ENABLE_DOWNLOAD_PROMPT,
    ],
    ["yarn install", "0"],
  );
  ran.splice(0);
  shell.runQualityGates({
    lint: new TextVo("l"),
    typecheck: new TextVo(""),
    build: new TextVo("b"),
    test: new TextVo("t"),
  });
  assert.deepEqual(
    ran.map((r) => r.cmd),
    ["l", "b", "t"],
  );
});

test("ShellExecutor restores files newly changed by quality gates (formatter snapshot)", () => {
  const snapshots = ["a.ts", "a.ts\nb.ts\nc d.ts"];
  const ran: string[] = [];
  const shell = new ShellExecutor({
    runFn: (cmd) => ran.push(cmd),
    captureFn: () => snapshots.shift() ?? "",
  });
  shell.runQualityGates(
    { lint: new TextVo("fmt") },
    { restoreFormatterChanges: true },
  );
  assert.deepEqual(ran, ["fmt", "git checkout -- 'b.ts' 'c d.ts'"]);
  assert.equal(shellQuote("$id's `x`.tsx"), "'$id'\\''s `x`.tsx'");
  const opts: Array<ShellOptions | undefined> = [];
  const cwdShell = new ShellExecutor({
    runFn: (_c, o) => opts.push(o),
    captureFn: (_c, o) => {
      opts.push(o);
      return "";
    },
  });
  cwdShell.setupPackageManager(
    { commands: { install: new TextVo("npm ci") } },
    { cwd: "/repo" },
  );
  cwdShell.runQualityGates(
    { test: new TextVo("t") },
    { restoreFormatterChanges: true, cwd: "/repo" },
  );
  assert.deepEqual(
    opts.map((o) => o?.cwd),
    ["/repo", "/repo", "/repo", "/repo"],
  );
  assert.equal(new ShellExecutor().capture("echo hi"), "hi");
});
