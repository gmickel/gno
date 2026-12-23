/**
 * Input schemas that several tool modules read while they load.
 *
 * Tool modules import `runTool` from `./index`, and `./index` imports them, so
 * a schema read at load time must live outside that cycle. This module must
 * not import another module from this directory.
 *
 * @module src/mcp/tools/input-schemas
 */

import { z } from "zod";

import { MEMORY_MAX_SCOPES } from "../../core/memory-record";
import {
  METADATA_FILTER_DESCRIPTION,
  metadataPredicateSchema,
} from "../../core/typed-metadata";

const queryModeSchema = z
  .object({
    mode: z.enum(["term", "intent", "hyde"]),
    text: z.string().trim().min(1),
  })
  .strict();

export const askInputSchema = z
  .object({
    query: z.string().trim().min(1),
    projectHints: z.array(z.string()).max(16).optional(),
    verify: z.literal(true),
    collection: z.string().optional(),
    limit: z.number().int().min(1).max(100).default(5),
    minScore: z.number().min(0).max(1).optional(),
    lang: z.string().optional(),
    intent: z.string().optional(),
    candidateLimit: z.number().int().min(1).max(100).optional(),
    exclude: z.array(z.string()).optional(),
    queryModes: z.array(queryModeSchema).optional(),
    filter: metadataPredicateSchema
      .optional()
      .describe(METADATA_FILTER_DESCRIPTION),
    tagsAll: z.array(z.string()).optional(),
    tagsAny: z.array(z.string()).optional(),
    since: z.string().optional(),
    until: z.string().optional(),
    categories: z.array(z.string()).optional(),
    author: z.string().optional(),
    graph: z.boolean().optional(),
    noGraph: z.boolean().optional(),
    noRerank: z.boolean().optional(),
    explain: z.boolean().optional(),
    maxAnswerTokens: z.number().int().positive().optional(),
    contextBudgetTokens: z.number().int().positive().optional(),
    contextBudgetBytes: z.number().int().positive().optional(),
  })
  .strict();

export const memoryScopesInputSchema = z
  .array(z.string().trim().min(1))
  .min(1, "At least one explicit scope is required")
  .max(MEMORY_MAX_SCOPES)
  .describe(
    `Explicit scopes (1-${MEMORY_MAX_SCOPES}, e.g. "project:gno"). Visibility is any-intersection; there is no implicit global scope`
  );

export const requestIdInputSchema = z
  .string()
  .describe(
    "Optional caller request ID (1-128 of A-Z a-z 0-9 . _ : -). Reuse the same ID when retrying the same write after a lost response; a new intent needs a new ID"
  );
