/**
 * SHA-256 hashes that Hugging Face publishes for model files.
 *
 * Requests go to the endpoint node-llama-cpp downloads from and carry the same
 * credentials, so a mirror or a gated repository works for both.
 *
 * @module src/llm/published-hash
 */

// node:os: homedir (no Bun equivalent)
import { homedir } from "node:os";
// node:path: join (no Bun path utils)
import { join } from "node:path";

import type { ParsedModelUri } from "./cache";

export type HfModel = Extract<ParsedModelUri, { scheme: "hf" }>;

/** One hash per file part in order; undefined when none can be read. */
export type PublishedHashes = (
  model: HfModel,
  signal?: AbortSignal
) => Promise<string[] | undefined>;

const REQUEST_TIMEOUT_MS = 15_000;
const MAX_REDIRECTS = 3;
const SPLIT_PART_PATTERN = /-(\d{5})-of-(\d{5})\.gguf$/;
const SHA256_ETAG_PATTERN = /^(?:W\/)?"?([0-9a-f]{64})"?$/i;
const RETRY_WITH_TOKEN = new Set([401, 403, 404]);

/** All parts of a split GGUF file; the file itself when it is not split. */
export function splitGgufParts(path: string): string[] {
  const match = SPLIT_PART_PATTERN.exec(path);
  const count = Number(match?.[2] ?? 0);
  if (!match || count < 1) return [path];
  const base = path.slice(0, match.index);
  return Array.from(
    { length: count },
    (_, index) =>
      `${base}-${String(index + 1).padStart(5, "0")}-of-${match[2]}.gguf`
  );
}

function endpoint(): string {
  for (const value of [process.env.MODEL_ENDPOINT, process.env.HF_ENDPOINT])
    if (value && URL.canParse(value))
      return value.endsWith("/") ? value : `${value}/`;
  return "https://huggingface.co/";
}

async function accessToken(): Promise<string | undefined> {
  if (process.env.HF_TOKEN) return process.env.HF_TOKEN;
  const hfHome =
    process.env.HF_HOME ||
    join(
      process.env.XDG_CACHE_HOME || join(homedir(), ".cache"),
      "huggingface"
    );
  const file = Bun.file(process.env.HF_TOKEN_PATH || join(hfHome, "token"));
  return (await file.text().catch(() => "")).trim() || undefined;
}

/** Like the download: without credentials first, then with the user's token. */
async function request(
  url: string,
  init: RequestInit & { headers?: Record<string, string> }
): Promise<Response> {
  const send = (credentials?: Record<string, string>): Promise<Response> =>
    fetch(url, { ...init, headers: { ...init.headers, ...credentials } });
  const response = await send();
  if (!RETRY_WITH_TOKEN.has(response.status)) return response;
  const token = await accessToken();
  return token ? send({ Authorization: `Bearer ${token}` }) : response;
}

async function publishedFileHash(
  model: HfModel,
  file: string,
  signal: AbortSignal
): Promise<string | undefined> {
  const path = file.split("/").map(encodeURIComponent).join("/");
  const base = endpoint();
  let url = `${base}${encodeURIComponent(model.org)}/${encodeURIComponent(model.repo)}/resolve/main/${path}`;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
    // The hash is on the redirect to the storage host, not on its target.
    const response = await request(url, {
      method: "HEAD",
      redirect: "manual",
      signal,
    });
    const hash = SHA256_ETAG_PATTERN.exec(
      response.headers.get("x-linked-etag") ?? ""
    )?.[1];
    if (hash) return hash.toLowerCase();
    // A renamed repository redirects within the endpoint first.
    const location = response.headers.get("location");
    const next = location && new URL(location, url);
    if (!next || next.origin !== new URL(base).origin) return undefined;
    url = next.href;
  }
  return undefined;
}

/** The file a quantization such as `Q8_0` stands for. */
async function quantizationFile(
  model: HfModel,
  quantization: string,
  signal: AbortSignal
): Promise<string | undefined> {
  const response = await request(
    `${endpoint()}v2/${encodeURIComponent(model.org)}/${encodeURIComponent(model.repo)}/manifests/${encodeURIComponent(quantization)}`,
    // Hugging Face adds the GGUF file name for this client only.
    { headers: { "User-Agent": "llama-cpp" }, signal }
  );
  if (!response.ok) return undefined;
  const manifest = (await response.json()) as {
    ggufFile?: { rfilename?: unknown };
  };
  const file = manifest.ggufFile?.rfilename;
  return typeof file === "string" ? file : undefined;
}

export const fetchPublishedHashes: PublishedHashes = async (model, signal) => {
  const timeout = AbortSignal.timeout(REQUEST_TIMEOUT_MS);
  const limit = signal ? AbortSignal.any([signal, timeout]) : timeout;
  try {
    const file = model.quantization
      ? await quantizationFile(model, model.quantization, limit)
      : model.file;
    // Binary parts (`.gguf.part1of2`) are stored joined; no hash covers that.
    if (!file?.endsWith(".gguf")) return undefined;
    const hashes = await Promise.all(
      splitGgufParts(file).map((part) => publishedFileHash(model, part, limit))
    );
    return hashes.every((hash) => hash !== undefined) ? hashes : undefined;
  } catch {
    // Unreachable or unexpected: the caller records the file as unverified.
    return undefined;
  }
};
