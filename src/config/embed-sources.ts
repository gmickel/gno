/**
 * Sources of finished embeddings: the `embedSources` setting and `--from`.
 *
 * @module src/config/embed-sources
 */

// node:path: Bun has no path utilities.
import { isAbsolute } from "node:path";
import { z } from "zod";

export const VECTOR_FILE_SUFFIX = ".gnovec";

/** A file made by `gno vec export`, or an SSH host `ssh` cannot read as an option. */
export function isValidSourceName(name: string): boolean {
  if (name.endsWith(VECTOR_FILE_SUFFIX)) return true;
  return name.length > 0 && !name.startsWith("-") && !/[\s\p{Cc}]/u.test(name);
}

const EmbedSourceNameSchema = z
  .string()
  .refine((name) => name !== "none" && isValidSourceName(name), {
    message: `Must be an SSH host such as "thor" or "me@thor", or a file ending in ${VECTOR_FILE_SUFFIX}`,
  })
  .refine(
    (name) =>
      !name.endsWith(VECTOR_FILE_SUFFIX) ||
      name.startsWith("~/") ||
      isAbsolute(name),
    { message: `A ${VECTOR_FILE_SUFFIX} file needs an absolute or ~/ path` }
  );

export const EmbedSourceSchema = z.union([
  EmbedSourceNameSchema,
  z.strictObject({
    host: EmbedSourceNameSchema,
    /** Command that starts GNO on that host, when `gno` is not found there. */
    command: z.string().min(1).optional(),
    /** Index name on that host. */
    index: z.string().min(1).optional(),
  }),
]);

export type EmbedSourceConfig = z.infer<typeof EmbedSourceSchema>;
