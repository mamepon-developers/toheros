import "reflect-metadata";
import assert from "node:assert/strict";
import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { DEFAULT_PROTECTED_GLOBS } from "../core/entities/constants/index.ts";
import type { FileBundleCandidateInputDto } from "../core/entities/dto/index.ts";
import {
  CountVo,
  FlagVo,
  PositiveIntVo,
  TextVo,
} from "../core/entities/vo/index.ts";
import { DI_TYPES } from "../src/DITypes.ts";
import { buildBaseContainer, buildThinkContainer } from "../src/di.config.ts";
import type { IFileBundleLogic } from "../src/logic/interfaces/IFileBundleLogic.ts";
import type { IWorkspaceFileReader } from "../src/workspace/interfaces/IWorkspaceFileReader.ts";

const utf8Len = (s: string): number => new TextEncoder().encode(s).byteLength;

const getLogic = (): IFileBundleLogic =>
  buildBaseContainer({}).get<IFileBundleLogic>(DI_TYPES.FileBundleLogic);

const getReader = (): IWorkspaceFileReader =>
  buildThinkContainer({}).get<IWorkspaceFileReader>(
    DI_TYPES.WorkspaceFileReader,
  );

const makeCandidate = (
  path: string,
  content: string,
  truncatedOnRead = false,
): FileBundleCandidateInputDto => ({
  path: new TextVo(path),
  content: new TextVo(content),
  byteSize: new CountVo(utf8Len(content)),
  truncatedOnRead: new FlagVo(truncatedOnRead),
});

describe("FileBundleLogic.extractCandidatePaths (#980)", () => {
  it("仕様書本文から候補パスを出現順・重複なしで抽出し、行番号・アンカーサフィックスを除去する", () => {
    const logic = getLogic();
    const body = [
      "## 1. 概要",
      "`src/handler/implement/ImplementHandler.ts:148-305` と `core/entities/vo/index.ts` を更新する。",
      "## 2. 変更対象",
      "- [ImplementThinkHandler.ts](src/handler/implement/ImplementThinkHandler.ts#L154-L180)",
      "- `./tests/file-bundle-logic.test.ts`",
      "- 再掲: `src/handler/implement/ImplementHandler.ts` / `core/entities/vo/index.ts`",
      "- テンプレート: `templates/caller-repo/child/.github/toheros.config.json`",
    ].join("\n");

    assert.deepEqual(logic.extractCandidatePaths(new TextVo(body)), [
      "src/handler/implement/ImplementHandler.ts",
      "core/entities/vo/index.ts",
      "src/handler/implement/ImplementThinkHandler.ts",
      "tests/file-bundle-logic.test.ts",
      "templates/caller-repo/child/.github/toheros.config.json",
    ]);
  });

  it("URL・絶対パス・../ を含むパス・拡張子の無いトークン・ワイルドカード・バイナリ拡張子・ロックファイルを除外する", () => {
    const logic = getLogic();
    const body = [
      "URL1: https://github.com/mamepon-developers/toheros/blob/develop/src/foo.ts",
      "URL2: [link](file:///Users/dev/work/src/bar.ts#L10)",
      "絶対パス: `/Users/dev/work/src/abs.ts` と `/etc/passwd.conf` と `~/src/home.ts` と `C:\\src\\win.ts`",
      "親参照: `../src/escape.ts` と `src/../core/sneak.ts` と `./../out.ts`",
      "拡張子なし: `src/handler/implement` と `core/entities/vo/` と `Impact/Severity` と `Node.js`",
      "glob: `src/router/**` と `tests/*.test.ts` と `src/{a,b}.ts`",
      "バイナリ/ロック: `docs/diagram.png` `assets/archive.zip` `sub/pnpm-lock.yaml` `sub/package-lock.json`",
      "有効な唯一のパス: `src/logic/implement/FileBundleLogic.ts`",
    ].join("\n");

    assert.deepEqual(logic.extractCandidatePaths(new TextVo(body)), [
      "src/logic/implement/FileBundleLogic.ts",
    ]);
  });
});

describe("FileBundleLogic 保護パス除外・シグネチャ抜粋・バイト上限 (#980)", () => {
  it("protectedGlobs に該当するパスを filterEditablePaths と buildBundle の双方で除外し、本文を一切注入しない", () => {
    const logic = getLogic();
    const protectedGlobs = [
      ...DEFAULT_PROTECTED_GLOBS,
      "src/repository/**",
      "src/router/implement/WorkflowRouter.ts",
    ];
    const paths = [
      ".github/workflows/lint.yml",
      "prompts/implementer.md",
      "src/repository/implement/ClaudeRepositoryImpl.ts",
      "src/router/implement/WorkflowRouter.ts",
      "src/logic/implement/ConfigLogic.ts",
    ];

    const protectedGlobVos = protectedGlobs.map((g) => new TextVo(g));
    const pathVos = paths.map((p) => new TextVo(p));

    assert.deepEqual(logic.filterEditablePaths(pathVos, protectedGlobVos), [
      "src/logic/implement/ConfigLogic.ts",
    ]);

    const bundle = logic.buildBundle({
      candidates: paths.map((p) =>
        makeCandidate(p, `export const marker = "${p}";`),
      ),
      protectedGlobs: protectedGlobVos,
    });
    assert.deepEqual(
      bundle.entries.map((e) => e.path.getValue()),
      ["src/logic/implement/ConfigLogic.ts"],
    );
    assert.equal(bundle.formatted.getValue().includes("implementer.md"), false);
    assert.equal(
      bundle.formatted.getValue().includes("ClaudeRepositoryImpl.ts"),
      false,
    );
    assert.equal(
      bundle.formatted.getValue().includes("WorkflowRouter.ts"),
      false,
    );
  });

  it("TypeScript ファイルから import / interface / type / class・メソッドのシグネチャを抜粋し実装本体を省略する", () => {
    const logic = getLogic();
    const tsSource = [
      'import { injectable } from "inversify";',
      "import type {",
      "  FooDto,",
      "  BarDto,",
      '} from "../../../core/entities/dto/index.ts";',
      "",
      "export type Mode = 'fast' | 'safe';",
      "",
      "export interface ISampleService {",
      "  run(input: FooDto, mode?: Mode): Promise<BarDto>;",
      "}",
      "",
      "@injectable()",
      "export class SampleService implements ISampleService {",
      "  private readonly label: string = 'default';",
      "  constructor(private readonly dep: string) {",
      "    console.log('ctor body omitted', dep);",
      "  }",
      "  async run(",
      "    input: FooDto,",
      "    mode: Mode = 'safe',",
      "  ): Promise<BarDto> {",
      "    const hiddenLocal = JSON.stringify(input);",
      "    if (mode === 'fast') {",
      "      return { ok: true, detail: hiddenLocal } as unknown as BarDto;",
      "    }",
      "    return { ok: false, detail: this.label } as unknown as BarDto;",
      "  }",
      "}",
    ].join("\n");

    const res = logic.extractSignatureExcerpt(
      "src/logic/implement/SampleService.ts",
      tsSource,
    );
    assert.equal(res.isExcerpted, true);
    assert.ok(res.excerpt.includes('import { injectable } from "inversify";'));
    assert.ok(res.excerpt.includes("export type Mode = 'fast' | 'safe';"));
    assert.ok(res.excerpt.includes("export interface ISampleService {"));
    assert.ok(
      res.excerpt.includes("run(input: FooDto, mode?: Mode): Promise<BarDto>;"),
    );
    assert.ok(res.excerpt.includes("@injectable()"));
    assert.ok(
      res.excerpt.includes(
        "export class SampleService implements ISampleService {",
      ),
    );
    assert.ok(
      res.excerpt.includes("constructor(private readonly dep: string)"),
    );
    assert.equal(res.excerpt.includes("ctor body omitted"), false);
    assert.equal(res.excerpt.includes("hiddenLocal"), false);
  });

  it("1 ファイル上限・合計上限・最大ファイル数の境界値を厳守し、マルチバイト文字を壊さず上限バイト以内に収める", () => {
    const logic = getLogic();
    const longJapanese = Array.from(
      { length: 120 },
      (_, i) =>
        `export type 日本語型定義_${i} = { readonly 説明: "あいうえお漢字テスト_${i}" };`,
    ).join("\n");

    // 1 ファイル上限 400 bytes
    const single = logic.extractSignatureExcerpt(
      "src/types/ja.ts",
      longJapanese,
      new PositiveIntVo(400),
    );
    assert.equal(single.isExcerpted, true);
    assert.ok(utf8Len(single.excerpt) <= 400);
    assert.equal(single.excerpt.includes("\uFFFD"), false);

    // 合計上限 900 bytes / 最大ファイル数 2
    const candidates = [
      makeCandidate("src/a/one.ts", longJapanese),
      makeCandidate("src/a/two.ts", longJapanese),
      makeCandidate("src/a/three.ts", longJapanese),
    ];
    const limited = logic.buildBundle({
      candidates,
      limits: {
        maxFiles: new PositiveIntVo(2),
        maxBytesPerFile: new PositiveIntVo(350),
        maxTotalBytes: new PositiveIntVo(900),
      },
    });
    assert.ok(limited.entries.length >= 1 && limited.entries.length <= 2);
    assert.ok(utf8Len(limited.formatted.getValue()) <= 900);
    assert.equal(
      limited.formatted.getValue().includes("src/a/three.ts"),
      false,
    );

    // ヘッダすら収まらない極小合計上限では空文字を返す
    const tiny = logic.buildBundle({
      candidates,
      limits: {
        maxTotalBytes: new PositiveIntVo(50),
      },
    });
    assert.equal(tiny.entries.length, 0);
    assert.equal(tiny.formatted.getValue(), "");
  });
});

describe("WorkspaceFileReader 安全読み取り・除外ルール (#980)", () => {
  it("存在しないパス・リポジトリ外への symlink 脱出・ディレクトリ・ロックファイル・バイナリを除外し、通常ファイルのみ読み取る", () => {
    const root = mkdtempSync(join(tmpdir(), "wfr-root-"));
    const outside = mkdtempSync(join(tmpdir(), "wfr-outside-"));
    try {
      mkdirSync(join(root, "src", "sub"), { recursive: true });
      writeFileSync(
        join(root, "src", "valid.ts"),
        "export const ok = 1;\n",
        "utf8",
      );
      writeFileSync(join(outside, "secret.ts"), "export const secret = 9;\n");
      symlinkSync(
        join(outside, "secret.ts"),
        join(root, "src", "escaped-link.ts"),
      );
      writeFileSync(join(root, "src", "pnpm-lock.yaml"), "lockfileVersion: 9");
      // NUL バイトを含むバイナリ
      writeFileSync(
        join(root, "src", "nul-binary.dat"),
        Buffer.from([0x65, 0x78, 0x00, 0x61, 0x62]),
      );
      // NUL バイトを含まない不正 UTF-8 バイナリ
      writeFileSync(
        join(root, "src", "bad-utf8.dat"),
        Buffer.from([0xff, 0xfe, 0xfd, 0x80, 0x81]),
      );
      // 読み取り上限を超えるファイル（マルチバイト境界の途中切断保護も検証）
      writeFileSync(
        join(root, "src", "huge.ts"),
        `export const text = "${"あ".repeat(200)}";\n`,
        "utf8",
      );

      const reader = getReader();
      const loaded = reader.readSafeTextFiles(
        [
          "src/valid.ts",
          "src/missing.ts",
          "src/escaped-link.ts",
          "src/sub",
          "src/pnpm-lock.yaml",
          "src/nul-binary.dat",
          "src/bad-utf8.dat",
          "src/huge.ts",
        ].map((p) => new TextVo(p)),
        { cwd: new TextVo(root), maxReadBytes: new PositiveIntVo(100) },
      );

      assert.deepEqual(
        loaded.map((f) => f.path.getValue()),
        ["src/valid.ts", "src/huge.ts"],
      );
      assert.equal(loaded[0]?.truncatedOnRead?.getValue(), false);
      assert.equal(loaded[1]?.truncatedOnRead?.getValue(), true);
      assert.equal(loaded[1]?.content.getValue().includes("\uFFFD"), false);
    } finally {
      rmSync(root, { recursive: true, force: true });
      rmSync(outside, { recursive: true, force: true });
    }
  });
});
