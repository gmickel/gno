/**
 * Per-file preparation: everything CPU-bound between a file's bytes and its
 * database write (fn-198).
 *
 * Conversion, metadata, tags, memory scopes, code regions, change-journal
 * structure (previous and next), chunking and link parsing run here as one
 * step. Sync runs it in the terminable file worker, so a file that overruns
 * its budget is stopped mid-step; where no worker can start (a compiled
 * executable, or injected test doubles) it runs in-process and the budget is
 * checked between steps. The main thread keeps every database read and write.
 *
 * @module src/ingestion/prepare-file
 */

import type { NormalizedContentTypeRule } from "../config";
import type {
  ConversionArtifact,
  ConvertInput,
  PipelineResult,
} from "../converters/types";
import type { DocumentStructureSnapshot } from "../core/change-diff";
import type { ChunkInput, DocLinkInput } from "../store/types";
import type { DocumentMetadata } from "./document-metadata";
import type { ChunkerPort, ChunkParams } from "./types";

import { MARKDOWN_CONVERTER_ID } from "../converters/native/markdown";
import { extractDocumentStructure } from "../core/change-diff";
import {
  normalizeMarkdownPath,
  normalizeWikiName,
  type ParsedLink,
  parseLinks,
} from "../core/links";
import { validateMemoryRecord } from "../core/memory-record";
import { MarkdownChunker } from "./chunker";
import { extractDocumentMetadata, extractTags } from "./document-metadata";
import { parseFrontmatterDetails } from "./frontmatter";
import { buildLineOffsets } from "./position";
import { type ExcludedRange, getExcludedRanges } from "./strip";

/** The previously indexed revision, for the change journal. */
export interface PreviousRevision {
  markdown: string;
  relPath: string;
  dateFields: Record<string, string> | null;
  converterId: string | null;
}

export interface PrepareFileRequest {
  convertOnly?: false;
  input: ConvertInput;
  /** Extension used for path-based content-type inference. */
  metadataExt: string;
  contentTypeRules: NormalizedContentTypeRule[];
  chunkParams: ChunkParams;
  collectionLanguageHint?: string;
  memoryManaged: boolean;
  /**
   * Whether this file is a Markdown source (the Markdown converter handles
   * it). The previous revision's links are read under this rule too, so a
   * non-Markdown source never journals link additions or removals.
   */
  markdownSource: boolean;
  previous: PreviousRevision | null;
}

/** Standalone conversion has no previous revision or indexing parameters. */
export type FileRequest =
  | PrepareFileRequest
  | { convertOnly: true; input: ConvertInput; previous?: never };

export interface PreparedFile {
  artifact: ConversionArtifact;
  metadata: DocumentMetadata;
  nextStructure: DocumentStructureSnapshot;
  chunkInputs: ChunkInput[];
  linkInputs: DocLinkInput[];
  tags: string[];
  /** Managed-memory scopes; null outside memory-managed collections. */
  memoryScopes: string[] | null;
}

/** Why a file was not prepared: a conversion error or a budget overrun. */
export interface PrepareFailure {
  code: string;
  message: string;
  details?: Record<string, unknown>;
}

export type PrepareOutcome =
  | { ok: true; value: PreparedFile }
  | { ok: false; error: PrepareFailure };

/** Both kinds of job return at least the converted artifact. */
export type FileOutcome =
  | PrepareOutcome
  | { ok: true; value: { artifact: ConversionArtifact } };

/** Named steps, in order; reported as progress and in overrun messages. */
export const PREPARE_PHASES = [
  "previous revision",
  "conversion",
  "metadata extraction",
  "code-region detection",
  "change-journal structure",
  "chunking",
  "link extraction",
] as const;

export type PreparePhase = (typeof PREPARE_PHASES)[number];

export interface PrepareHooks {
  convert: (input: ConvertInput) => Promise<PipelineResult>;
  chunker: ChunkerPort;
  /** Called once the previous revision's structure is known (if any). */
  onPrevious: (structure: DocumentStructureSnapshot) => void;
  /** Called as each step starts. */
  onPhase: (phase: PreparePhase) => void;
  /** In-process budget checkpoint after a step; null to continue. */
  check: (phase: PreparePhase) => PrepareFailure | null;
}

// Every syntax in parseLinks needs "[" (Markdown, wiki) or "{{" (Logseq
// block embeds). Only compute code exclusions when a link is possible.
const linkExclusions = (
  markdown: string,
  markdownSource: boolean
): ExcludedRange[] | null =>
  markdownSource && (markdown.includes("[") || markdown.includes("{{"))
    ? getExcludedRanges(markdown)
    : null;

// An explicit empty list keeps extractDocumentStructure from parsing again.
const parseFileLinks = (
  markdown: string,
  exclusions: ExcludedRange[] | null,
  lineOffsets?: number[]
): ParsedLink[] =>
  exclusions
    ? parseLinks(
        markdown,
        lineOffsets ?? buildLineOffsets(markdown),
        exclusions
      )
    : [];

const toLinkInputs = (
  parsedLinks: readonly ParsedLink[],
  relPath: string
): DocLinkInput[] => {
  const linkInputs: DocLinkInput[] = [];
  for (const link of parsedLinks) {
    let targetRefNorm: string;
    if (link.kind === "wiki") {
      targetRefNorm = normalizeWikiName(link.targetRef);
    } else {
      // Markdown links with a collection prefix are not supported, and a
      // link that escapes the collection root is skipped.
      if (link.targetCollection) continue;
      const resolved = normalizeMarkdownPath(link.targetRef, relPath);
      if (!resolved) continue;
      targetRefNorm = resolved;
    }
    linkInputs.push({
      targetRef: link.targetRef,
      targetRefNorm,
      targetAnchor: link.targetAnchor,
      targetCollection: link.targetCollection,
      linkType: link.kind,
      linkText: link.displayText,
      startLine: link.startLine,
      startCol: link.startCol,
      endLine: link.endLine,
      endCol: link.endCol,
    });
  }
  return linkInputs;
};

/** Indexing needs the full preparation. Standalone conversion stops at the mirror. */
export function prepareFile(
  request: PrepareFileRequest,
  hooks: PrepareHooks
): Promise<PrepareOutcome>;
export function prepareFile(
  request: FileRequest,
  hooks: PrepareHooks
): Promise<FileOutcome>;
export async function prepareFile(
  request: FileRequest,
  hooks: PrepareHooks
): Promise<FileOutcome> {
  const { input, previous } = request;
  const relPath = input.relativePath;
  const step = (phase: PreparePhase): PrepareFailure | null =>
    hooks.check(phase);

  // The previous revision's structure comes first, so a file stopped later
  // still journals the evidence it had.
  let previousRanges: ExcludedRange[] | null = null;
  if (previous) {
    hooks.onPhase("previous revision");
    previousRanges = linkExclusions(previous.markdown, request.markdownSource);
    hooks.onPrevious(
      extractDocumentStructure(
        previous.markdown,
        previous.relPath,
        previous.dateFields,
        {
          markdownSource: request.markdownSource,
          parsedLinks: parseFileLinks(previous.markdown, previousRanges),
        }
      )
    );
    const stop = step("previous revision");
    if (stop) return { ok: false, error: stop };
  }

  hooks.onPhase("conversion");
  const converted = await hooks.convert(input);
  if (!converted.ok) {
    return {
      ok: false,
      error: {
        code: converted.error.code,
        message: converted.error.message,
        details: converted.error.details,
      },
    };
  }
  const artifact = converted.value;
  const stopAfterConversion = step("conversion");
  if (stopAfterConversion) return { ok: false, error: stopAfterConversion };

  if (request.convertOnly) return { ok: true, value: { artifact } };

  hooks.onPhase("metadata extraction");
  const markdown = artifact.markdown;
  const frontmatter = parseFrontmatterDetails(markdown);
  const metadata = extractDocumentMetadata(
    markdown,
    relPath,
    request.metadataExt,
    request.contentTypeRules,
    frontmatter
  );
  const tags = extractTags(markdown, frontmatter);
  let memoryScopes: string[] | null = null;
  if (request.memoryManaged) {
    const memoryRecord = validateMemoryRecord(markdown);
    // Indexed scopes are the validated set, or none when malformed.
    memoryScopes = memoryRecord.ok
      ? memoryRecord.record.frontmatter.scopes
      : [];
    // A memory fact's content date is its record date (`memory.createdAt`)
    // unless its frontmatter names an explicit date of its own.
    if (memoryRecord.ok && !metadata.frontmatterDate) {
      metadata.frontmatterDate = memoryRecord.record.frontmatter.createdAt;
    }
  }
  const stopAfterMetadata = step("metadata extraction");
  if (stopAfterMetadata) return { ok: false, error: stopAfterMetadata };

  hooks.onPhase("code-region detection");
  const markdownSource = artifact.meta.converterId === MARKDOWN_CONVERTER_ID;
  // Unchanged content (a re-ingest) reuses the previous revision's parse.
  const excludedRanges =
    markdownSource && previousRanges && previous?.markdown === markdown
      ? previousRanges
      : linkExclusions(markdown, markdownSource);
  const stopAfterRanges = step("code-region detection");
  if (stopAfterRanges) return { ok: false, error: stopAfterRanges };

  hooks.onPhase("change-journal structure");
  const lineOffsets = buildLineOffsets(markdown);
  const parsedLinks = parseFileLinks(markdown, excludedRanges, lineOffsets);
  const nextStructure = extractDocumentStructure(
    markdown,
    relPath,
    metadata.dateFields,
    {
      markdownSource,
      lineOffsets,
      parsedLinks,
      frontmatter,
    }
  );
  const stopAfterStructure = step("change-journal structure");
  if (stopAfterStructure) return { ok: false, error: stopAfterStructure };

  hooks.onPhase("chunking");
  const chunkLanguageHint =
    artifact.languageHint ?? request.collectionLanguageHint;
  const rawChunks =
    hooks.chunker instanceof MarkdownChunker
      ? hooks.chunker.chunk(
          markdown,
          request.chunkParams,
          chunkLanguageHint,
          relPath,
          lineOffsets
        )
      : hooks.chunker.chunk(
          markdown,
          request.chunkParams,
          chunkLanguageHint,
          relPath
        );
  const chunkInputs: ChunkInput[] = rawChunks.map((c) => ({
    seq: c.seq,
    pos: c.pos,
    text: c.text,
    startLine: c.startLine,
    endLine: c.endLine,
    language: c.language ?? undefined,
    tokenCount: c.tokenCount ?? undefined,
  }));
  const stopAfterChunking = step("chunking");
  if (stopAfterChunking) return { ok: false, error: stopAfterChunking };

  hooks.onPhase("link extraction");
  const linkInputs = toLinkInputs(parsedLinks, relPath);
  const stopAfterLinks = step("link extraction");
  if (stopAfterLinks) return { ok: false, error: stopAfterLinks };

  return {
    ok: true,
    value: {
      artifact,
      metadata,
      nextStructure,
      chunkInputs,
      linkInputs,
      tags,
      memoryScopes,
    },
  };
}

export interface PathProjectionRequest {
  /** The stored mirror of the document being relocated. */
  markdown: string;
  previousRelPath: string;
  relPath: string;
  /** Extension used for path-based content-type inference. */
  metadataExt: string;
  contentTypeRules: NormalizedContentTypeRule[];
  /** Whether the stored mirror came from the Markdown converter. */
  markdownSource: boolean;
  previousDateFields: Record<string, string> | null;
}

export interface PathProjection {
  metadata: DocumentMetadata;
  linkInputs: DocLinkInput[];
  previousStructure: DocumentStructureSnapshot;
  nextStructure: DocumentStructureSnapshot;
}

/**
 * Re-derive what depends on a document's path (path-based content type,
 * Markdown link resolution, the change-journal link summary) from its stored
 * mirror, exactly as `prepareFile` would for an unchanged conversion at
 * `relPath`. Used by explicit relocation, which never reconverts a file whose
 * name is unchanged.
 */
export function projectRelocatedPath(
  request: PathProjectionRequest
): PathProjection {
  const { markdown, markdownSource } = request;
  const frontmatter = parseFrontmatterDetails(markdown);
  const metadata = extractDocumentMetadata(
    markdown,
    request.relPath,
    request.metadataExt,
    request.contentTypeRules,
    frontmatter
  );
  const excludedRanges = linkExclusions(markdown, markdownSource);
  const lineOffsets = buildLineOffsets(markdown);
  const parsedLinks = parseFileLinks(markdown, excludedRanges, lineOffsets);
  const options = {
    markdownSource,
    lineOffsets,
    parsedLinks,
    frontmatter,
  };
  return {
    metadata,
    linkInputs: toLinkInputs(parsedLinks, request.relPath),
    previousStructure: extractDocumentStructure(
      markdown,
      request.previousRelPath,
      request.previousDateFields,
      options
    ),
    nextStructure: extractDocumentStructure(
      markdown,
      request.relPath,
      metadata.dateFields,
      options
    ),
  };
}
