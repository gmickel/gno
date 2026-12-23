/**
 * gno collection list - List all collections
 */

import type { Collection } from "../../../config";

import { loadConfig } from "../../../config";
import {
  detectCollectionWorkspace,
  formatLinkWorkspace,
} from "../../../core/link-workspace";
import { bold, cyan, dim } from "../../colors";
import { CliError } from "../../errors";

/**
 * Strip ANSI escape sequences and control characters from string.
 * Prevents terminal injection from user-controlled config values.
 */
function sanitize(input: string): string {
  // Strip ANSI escape sequences
  // oxlint-disable-next-line no-control-regex -- intentional for sanitization
  return input.replace(/\x1b\[[0-9;]*m/g, "").replace(/[\x00-\x1f\x7f]/g, "");
}

interface ListOptions {
  configPath?: string;
  json?: boolean;
  md?: boolean;
}

type ListedCollection = Collection & {
  /** Effective link workspace root (detected or configured). */
  effectiveWorkspaceRoot?: string;
  workspaceSource: ReturnType<typeof detectCollectionWorkspace>["source"];
};

/** Resolve each collection's effective link workspace from the filesystem. */
const withLinkWorkspaces = (collections: Collection[]): ListedCollection[] =>
  collections.map((collection) => {
    const workspace = detectCollectionWorkspace(collection);
    return {
      ...collection,
      ...(workspace.root ? { effectiveWorkspaceRoot: workspace.root } : {}),
      workspaceSource: workspace.source,
    };
  });

const linkWorkspaceLine = (collection: ListedCollection): string | null =>
  formatLinkWorkspace({
    workspaceRoot: collection.effectiveWorkspaceRoot,
    workspaceSource: collection.workspaceSource,
  });

function formatMarkdown(collections: ListedCollection[]): string {
  const lines: string[] = ["# Collections", ""];
  if (collections.length === 0) {
    lines.push("No collections configured.");
    return lines.join("\n");
  }

  for (const coll of collections) {
    lines.push(`## ${coll.name}`, "");
    lines.push(`- **Path:** ${coll.path}`);
    lines.push(`- **Pattern:** ${coll.pattern}`);
    if (coll.include.length > 0) {
      lines.push(`- **Include:** ${coll.include.join(", ")}`);
    }
    if (coll.exclude.length > 0) {
      lines.push(`- **Exclude:** ${coll.exclude.join(", ")}`);
    }
    if (coll.updateCmd) {
      lines.push(`- **Update Command:** \`${coll.updateCmd}\``);
    }
    const workspace = linkWorkspaceLine(coll);
    if (workspace) lines.push(`- **Link workspace:** ${workspace}`);
    lines.push("");
  }
  return lines.join("\n");
}

function formatTerminal(collections: ListedCollection[]): string {
  if (collections.length === 0) {
    return dim("No collections configured.");
  }

  const lines: string[] = [
    `${bold("Collections")} ${dim(`(${collections.length})`)}`,
    "",
  ];
  for (const coll of collections) {
    // Sanitize all user-controlled values to prevent terminal injection
    const name = sanitize(coll.name);
    const path = sanitize(coll.path);
    const pattern = sanitize(coll.pattern);
    const include = coll.include.map(sanitize);
    const exclude = coll.exclude.map(sanitize);
    const updateCmd = coll.updateCmd ? sanitize(coll.updateCmd) : undefined;

    lines.push(`  ${cyan(bold(name))}`);
    lines.push(`    ${dim("Path:")}    ${path}`);
    lines.push(`    ${dim("Pattern:")} ${pattern}`);
    if (include.length > 0) {
      lines.push(`    ${dim("Include:")} ${include.join(", ")}`);
    }
    if (exclude.length > 0) {
      lines.push(`    ${dim("Exclude:")} ${dim(exclude.join(", "))}`);
    }
    if (updateCmd) {
      lines.push(`    ${dim("Update:")}  ${updateCmd}`);
    }
    const workspace = linkWorkspaceLine(coll);
    if (workspace) {
      lines.push(`    ${dim("Links:")}   workspace ${sanitize(workspace)}`);
    }
    lines.push("");
  }
  return lines.join("\n");
}

export async function collectionList(options: ListOptions): Promise<void> {
  // Load config
  const result = await loadConfig(options.configPath);
  if (!result.ok) {
    throw new CliError(
      "RUNTIME",
      `Failed to load config: ${result.error.message}`
    );
  }

  const config = result.value;

  // Format and output
  const collections = withLinkWorkspaces(config.collections);
  let output: string;
  if (options.json) {
    output = JSON.stringify(collections, null, 2);
  } else if (options.md) {
    output = formatMarkdown(collections);
  } else {
    output = formatTerminal(collections);
  }

  process.stdout.write(`${output}\n`);
}
