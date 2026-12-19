import { existsSync, readFileSync, realpathSync, statSync } from "node:fs";
import { isAbsolute, relative, resolve } from "node:path";
import type { SupportedLocale } from "../i18n/index.ts";
import { type ILogger, Logger } from "./Logger.ts";
import { PROMPTS_DIR, TEMPLATES_DIR } from "./Paths.ts";

export type TemplateVariables = Record<
  string,
  string | number | boolean | null | undefined
>;

export interface ITemplateRenderer {
  renderTemplateString(template: string, variables?: TemplateVariables): string;
  renderPrompt(promptFileName: string, variables?: TemplateVariables): string;
  renderMarkdownTemplate(
    templateFileName: string,
    variables?: TemplateVariables,
  ): string;
  renderLocalizedMarkdownTemplate(
    templateFileName: string,
    locale: SupportedLocale | string,
    variables?: TemplateVariables,
  ): string;
  renderMarkdownTemplateWithOverride(
    builtinTemplateFileName: string,
    overridePath: string | null | undefined,
    variables?: TemplateVariables,
    options?: { repoRoot?: string; locale?: SupportedLocale | string },
  ): string;
}

export type TemplateRendererOptions = {
  promptsDir?: string;
  templatesDir?: string;
  logger?: ILogger;
};

const isInsideDirectory = (
  root: string,
  target: string,
  rel = relative(root, target),
): boolean => rel !== "" && !rel.startsWith("..") && !isAbsolute(rel);

/** Resolves `relPath` under `root`; returns the real file path or `null` (absolute, `..`/symlink escape, missing, non-file). */
export function resolveSafeFilePath(
  root: string,
  relPath: string | null | undefined,
): string | null {
  const trimmed = String(relPath ?? "").trim();
  if (!trimmed || isAbsolute(trimmed)) return null;
  const base = resolve(root);
  const candidate = resolve(base, trimmed);
  if (!isInsideDirectory(base, candidate) || !existsSync(candidate))
    return null;
  try {
    const realCandidate = realpathSync(candidate);
    return isInsideDirectory(realpathSync(base), realCandidate) &&
      statSync(realCandidate).isFile()
      ? realCandidate
      : null;
  } catch {
    return null;
  }
}

/** Stateless `{{VARIABLE}}` renderer for prompts (`prompts/*.md`) and Markdown templates (`templates/**`). */
export class TemplateRenderer implements ITemplateRenderer {
  private readonly promptsDir: string;
  private readonly templatesDir: string;
  private readonly logger: ILogger;

  constructor(options: TemplateRendererOptions = {}) {
    this.promptsDir = options.promptsDir ?? PROMPTS_DIR;
    this.templatesDir = options.templatesDir ?? TEMPLATES_DIR;
    this.logger = options.logger ?? new Logger();
  }

  /** Single-pass replacement: immune to recursive expansion and `$` replacement patterns. */
  renderTemplateString(
    template: string,
    variables: TemplateVariables = {},
  ): string {
    return template.replace(
      /\{\{([A-Z0-9_]+)\}\}/g,
      (match: string, key: string) =>
        Object.hasOwn(variables, key) ? String(variables[key] ?? "") : match,
    );
  }

  renderPrompt(
    promptFileName: string,
    variables: TemplateVariables = {},
  ): string {
    return this.renderBuiltin(this.promptsDir, promptFileName, variables);
  }
  renderMarkdownTemplate(
    templateFileName: string,
    variables: TemplateVariables = {},
  ): string {
    return this.renderBuiltin(this.templatesDir, templateFileName, variables);
  }

  /** Search order: `templates/locales/<locale>/` → `templates/github/<locale>/` → (non-en) the same for `en` → Japanese `templates/<file>`. Unsafe locale names and paths escaping the templates root are skipped. */
  renderLocalizedMarkdownTemplate(
    templateFileName: string,
    locale: SupportedLocale | string,
    variables: TemplateVariables = {},
  ): string {
    const normalizedLocale = typeof locale === "string" ? locale.trim() : "";
    if (
      /^[A-Za-z0-9_-]+$/.test(normalizedLocale) &&
      normalizedLocale !== "ja"
    ) {
      const searchLocales =
        normalizedLocale === "en" ? ["en"] : [normalizedLocale, "en"];
      for (const searchLocale of searchLocales) {
        const localizedPath = this.resolveLocalizedTemplatePath(
          templateFileName,
          searchLocale,
        );
        if (localizedPath) {
          return this.renderTemplateString(
            readFileSync(localizedPath, "utf8"),
            variables,
          );
        }
      }
    }
    return this.renderMarkdownTemplate(templateFileName, variables);
  }

  private resolveLocalizedTemplatePath(
    templateFileName: string,
    locale: string,
  ): string | null {
    const rootDir = resolve(this.templatesDir);
    const candidates: Array<{ base: string; rel: string }> = [
      {
        base: resolve(this.templatesDir, "locales", locale),
        rel: templateFileName,
      },
    ];
    if (templateFileName.startsWith("github/")) {
      candidates.push({
        base: resolve(this.templatesDir, "github", locale),
        rel: templateFileName.slice("github/".length),
      });
    }
    for (const candidate of candidates) {
      if (!isInsideDirectory(rootDir, candidate.base)) continue;
      const localizedPath = resolveSafeFilePath(candidate.base, candidate.rel);
      if (localizedPath) return localizedPath;
    }
    return null;
  }

  /** Renders a caller-repository template when it safely resolves inside `repoRoot`; otherwise falls back to the localized/built-in one. */
  renderMarkdownTemplateWithOverride(
    builtinTemplateFileName: string,
    overridePath: string | null | undefined,
    variables: TemplateVariables = {},
    options: { repoRoot?: string; locale?: SupportedLocale | string } = {},
  ): string {
    const requested = String(overridePath ?? "").trim();
    const resolved = requested
      ? resolveSafeFilePath(options.repoRoot ?? process.cwd(), requested)
      : null;
    if (resolved) {
      try {
        return this.renderTemplateString(
          readFileSync(resolved, "utf8"),
          variables,
        );
      } catch (err) {
        this.logger.warn(
          `[template-renderer] Failed to read custom template "${requested}"; using built-in "${builtinTemplateFileName}".`,
          { error: err },
        );
      }
    } else if (requested) {
      this.logger.warn(
        `[template-renderer] Custom template "${requested}" is missing or outside the repository; using built-in "${builtinTemplateFileName}".`,
      );
    }
    return options.locale
      ? this.renderLocalizedMarkdownTemplate(
          builtinTemplateFileName,
          options.locale,
          variables,
        )
      : this.renderMarkdownTemplate(builtinTemplateFileName, variables);
  }

  private renderBuiltin(
    dir: string,
    fileName: string,
    variables: TemplateVariables,
  ): string {
    const filePath = resolveSafeFilePath(dir, fileName);
    if (!filePath)
      throw new Error(`Template "${fileName}" not found or outside ${dir}`);
    return this.renderTemplateString(readFileSync(filePath, "utf8"), variables);
  }
}
