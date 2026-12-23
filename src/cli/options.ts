/**
 * Output format selection and validation.
 * Implements conditional defaults per spec.
 *
 * @module src/cli/options
 */

import {
  normalizeProjectAffinityValues,
  ProjectAffinityInputError,
} from "../core/project-affinity-surface";
import {
  normalizeMetadataPredicate,
  type MetadataPredicate,
} from "../core/typed-metadata";
import { CliError } from "./errors";

// ─────────────────────────────────────────────────────────────────────────────
// Types
// ─────────────────────────────────────────────────────────────────────────────

export type OutputFormat = "terminal" | "json" | "files" | "csv" | "md" | "xml";

export interface CliProjectAffinityOptions {
  projectAffinityDisabled: boolean;
  projectRoots: string[];
}

/**
 * Map repeatable `-c` values for search/vsearch/query: one value keeps the
 * single-collection `collection` path; two or more form the allowlist.
 */
export const splitCollectionFlags = (
  value: unknown
): { collection?: string; collections?: string[] } => {
  const values = Array.isArray(value)
    ? (value as string[])
    : typeof value === "string"
      ? [value]
      : [];
  if (values.length === 0) return {};
  if (values.length === 1) return { collection: values[0] };
  return { collections: values };
};

export const collectRepeatableValue = (
  value: string,
  previous: string[] = []
): string[] => [...previous, value];

export const parseCliProjectAffinityOptions = (
  options: Record<string, unknown>
): CliProjectAffinityOptions => {
  try {
    const projectRoots = normalizeProjectAffinityValues(
      Array.isArray(options.projectRoot)
        ? (options.projectRoot as string[])
        : undefined,
      "project roots"
    );
    const projectAffinityDisabled = options.projectAffinity === false;
    if (projectAffinityDisabled && projectRoots.length > 0) {
      throw new ProjectAffinityInputError(
        "--no-project-affinity cannot be combined with --project-root"
      );
    }
    return { projectAffinityDisabled, projectRoots };
  } catch (error) {
    throw new CliError(
      "VALIDATION",
      error instanceof Error ? error.message : "Invalid project affinity input"
    );
  }
};

// ─────────────────────────────────────────────────────────────────────────────
// Format Support Matrix (per spec/cli.md)
// ─────────────────────────────────────────────────────────────────────────────

// Command IDs for consistent referencing
export const CMD = {
  search: "search",
  vsearch: "vsearch",
  query: "query",
  queryDiagnose: "query.diagnose",
  bench: "bench",
  ask: "ask",
  get: "get",
  multiGet: "multi-get",
  convert: "convert",
  ls: "ls",
  status: "status",
  peek: "peek",
  publishExport: "publish.export",
  collectionList: "collection.list",
  contextList: "context.list",
  contextCheck: "context.check",
  contextBuild: "context.build",
  contextVerify: "context.verify",
  contextSaved: "context.saved",
  modelsList: "models.list",
  modelsVerify: "models.verify",
  tagsList: "tags.list",
  metadataList: "metadata",
  linksList: "links.list",
  backlinks: "backlinks",
  similar: "similar",
  graph: "graph",
  graphQuery: "graph.query",
  changes: "changes",
  diff: "diff",
  impact: "impact",
  capture: "capture",
  remember: "remember",
  recall: "recall",
} as const;

export type CommandId = (typeof CMD)[keyof typeof CMD];

const FORMAT_SUPPORT: Record<CommandId, OutputFormat[]> = {
  [CMD.search]: ["terminal", "json", "files", "csv", "md", "xml"],
  [CMD.vsearch]: ["terminal", "json", "files", "csv", "md", "xml"],
  [CMD.query]: ["terminal", "json", "files", "csv", "md", "xml"],
  [CMD.queryDiagnose]: ["terminal", "json"],
  [CMD.bench]: ["terminal", "json"],
  [CMD.ask]: ["terminal", "json", "md"],
  [CMD.get]: ["terminal", "json", "md"],
  [CMD.multiGet]: ["terminal", "json", "files", "md"],
  [CMD.convert]: ["terminal", "json"],
  [CMD.ls]: ["terminal", "json", "files", "md"],
  [CMD.status]: ["terminal", "json"],
  [CMD.peek]: ["terminal", "json"],
  [CMD.publishExport]: ["terminal", "json"],
  [CMD.collectionList]: ["terminal", "json", "md"],
  [CMD.contextList]: ["terminal", "json", "md"],
  [CMD.contextCheck]: ["terminal", "json", "md"],
  [CMD.contextBuild]: ["terminal", "json", "md"],
  [CMD.contextVerify]: ["terminal", "json", "md"],
  [CMD.contextSaved]: ["terminal", "json"],
  [CMD.modelsList]: ["terminal", "json"],
  [CMD.modelsVerify]: ["terminal", "json"],
  [CMD.tagsList]: ["terminal", "json", "md"],
  [CMD.metadataList]: ["terminal", "json", "md"],
  [CMD.linksList]: ["terminal", "json", "md"],
  [CMD.backlinks]: ["terminal", "json", "md"],
  [CMD.similar]: ["terminal", "json", "md"],
  // graph uses custom --dot/--mermaid flags (not OutputFormat) and writes via terminal output
  [CMD.graph]: ["json", "terminal"],
  [CMD.graphQuery]: ["terminal", "json"],
  [CMD.changes]: ["terminal", "json"],
  [CMD.diff]: ["terminal", "json"],
  [CMD.impact]: ["terminal", "json"],
  [CMD.capture]: ["terminal", "json"],
  [CMD.remember]: ["terminal", "json"],
  [CMD.recall]: ["terminal", "json"],
};

// ─────────────────────────────────────────────────────────────────────────────
// Format Selection
// ─────────────────────────────────────────────────────────────────────────────

export interface FormatFlags {
  json?: boolean;
  files?: boolean;
  csv?: boolean;
  md?: boolean;
  xml?: boolean;
}

/**
 * Select output format from flags.
 * Throws if multiple format flags are set.
 */
export function selectOutputFormat(flags: FormatFlags): OutputFormat {
  const selected: OutputFormat[] = [];
  if (flags.json) {
    selected.push("json");
  }
  if (flags.files) {
    selected.push("files");
  }
  if (flags.csv) {
    selected.push("csv");
  }
  if (flags.md) {
    selected.push("md");
  }
  if (flags.xml) {
    selected.push("xml");
  }

  if (selected.length > 1) {
    throw new CliError(
      "VALIDATION",
      `Conflicting output formats: ${selected.join(", ")}. Choose one.`
    );
  }

  return selected[0] ?? "terminal";
}

/**
 * Assert format is supported for command.
 */
export function assertFormatSupported(
  cmd: CommandId,
  format: OutputFormat
): void {
  const supported = FORMAT_SUPPORT[cmd];
  if (!supported.includes(format)) {
    throw new CliError(
      "VALIDATION",
      `Format --${format} is not supported by '${cmd}'. Supported: ${supported.join(", ")}`
    );
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Conditional Defaults
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Get default limit based on format.
 * Spec: 5 for terminal, 20 for structured output.
 */
export function getDefaultLimit(format: OutputFormat): number {
  return format === "terminal" ? 5 : 20;
}

// ─────────────────────────────────────────────────────────────────────────────
// Numeric Option Parsing
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Parse and validate a positive integer option.
 * Throws CliError on invalid input.
 */
/**
 * Optional run bound (`--max-chunks`, `--max-seconds`): a whole positive
 * safe integer, rejecting values like `2.9`, `1e3` or `7junk` that
 * parseInt would truncate.
 */
export function parseRunLimit(
  name: string,
  value: unknown
): number | undefined {
  if (value === undefined) return undefined;
  const text = (
    typeof value === "string" ? value : JSON.stringify(value)
  ).trim();
  const num = Number(text);
  if (!/^[0-9]+$/.test(text) || !Number.isSafeInteger(num) || num < 1) {
    throw new CliError(
      "VALIDATION",
      `--${name} must be a positive whole number, got: ${text}`
    );
  }
  return num;
}

export function parsePositiveInt(name: string, value: unknown): number {
  if (value === undefined || value === null) {
    throw new CliError("VALIDATION", `--${name} requires a value`);
  }
  const strValue = typeof value === "string" ? value : String(value as number);
  const num = Number.parseInt(strValue, 10);
  if (Number.isNaN(num)) {
    throw new CliError(
      "VALIDATION",
      `--${name} must be a number, got: ${strValue}`
    );
  }
  if (num < 1) {
    throw new CliError("VALIDATION", `--${name} must be positive, got: ${num}`);
  }
  return num;
}

/**
 * Parse optional positive integer, returning undefined if not provided.
 */
export function parseOptionalPositiveInt(
  name: string,
  value: unknown
): number | undefined {
  if (value === undefined || value === null) {
    return;
  }
  return parsePositiveInt(name, value);
}

/**
 * Parse optional float, returning undefined if not provided.
 */
export function parseOptionalFloat(
  name: string,
  value: unknown
): number | undefined {
  if (value === undefined || value === null) {
    return;
  }
  const strValue = typeof value === "string" ? value : String(value as number);
  const num = Number.parseFloat(strValue);
  if (Number.isNaN(num)) {
    throw new CliError(
      "VALIDATION",
      `--${name} must be a number, got: ${strValue}`
    );
  }
  return num;
}

export const parseCliMetadataFilter = (
  value: unknown
): MetadataPredicate | undefined => {
  if (value === undefined) return undefined;
  try {
    if (typeof value !== "string") throw new Error("Expected JSON text");
    return normalizeMetadataPredicate(JSON.parse(value));
  } catch (error) {
    throw new CliError(
      "VALIDATION",
      `filter: ${error instanceof Error ? error.message : "Invalid predicate"}`
    );
  }
};
