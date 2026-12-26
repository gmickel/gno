import { Minimatch, sep } from "minimatch";

import type { StorePort } from "../store/types";

import { isGlobPattern } from "./ref-parser";

// Only one literal directory and a simple filename glob. Minimatch can
// collapse separators and "..", negate a pattern, or accept backslashes
// on Windows. Keep this subset short enough to never skip a length error.
const SIMPLE_GLOB = /^([a-zA-Z0-9_-]{1,255})\/\*[a-zA-Z0-9._-]{0,255}$/;

export async function expandGlobs(
  refs: string[],
  store: StorePort,
  onListError: "ignore" | "invalid_ref"
): Promise<{ expanded: string[]; invalidRefs: string[] }> {
  const expanded: string[] = [];
  const invalidRefs: string[] = [];

  for (const ref of refs) {
    if (!isGlobPattern(ref)) {
      expanded.push(ref);
      continue;
    }

    const slashIdx = ref.indexOf("/");
    if (slashIdx === -1) {
      invalidRefs.push(ref);
      continue;
    }

    const collection = ref.slice(0, slashIdx);
    const pattern = ref.slice(slashIdx + 1);
    const directory = sep === "/" ? SIMPLE_GLOB.exec(pattern)?.[1] : undefined;
    const listResult = await store.listActiveDocumentPaths(
      collection,
      directory
    );
    if (!listResult.ok) {
      if (onListError === "invalid_ref") invalidRefs.push(ref);
      continue;
    }

    // As before, a pattern is only validated when there is an active path.
    if (listResult.value.length === 0) continue;
    const matcher = new Minimatch(pattern);
    for (const path of listResult.value) {
      if (matcher.match(path)) {
        expanded.push(`${collection}/${path}`);
      }
    }
  }

  return { expanded, invalidRefs };
}
