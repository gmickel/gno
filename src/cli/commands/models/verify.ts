/**
 * gno models verify command implementation.
 * Compare cached models with the hashes Hugging Face publishes.
 *
 * @module src/cli/commands/models/verify
 */

import type { ModelVerification } from "../../../llm/cache";
import type { ModelType } from "../../../llm/types";

import { getModelsCachePath } from "../../../app/constants";
import { createDefaultConfig, loadConfig } from "../../../config";
import { ModelCache } from "../../../llm/cache";
import { resolveDownloadPolicy } from "../../../llm/policy";
import { getActivePreset } from "../../../llm/registry";

// ─────────────────────────────────────────────────────────────────────────────
// Types
// ─────────────────────────────────────────────────────────────────────────────

export interface ModelsVerifyOptions {
  /** Override config path */
  configPath?: string;
  /** `--offline`: make no request (HF_HUB_OFFLINE and GNO_OFFLINE also apply) */
  offline?: boolean;
}

export interface VerifiedModel extends ModelVerification {
  /** Steps that repair a damaged model, in order. */
  repair?: string[];
}

export interface ModelsVerifyResult {
  models: VerifiedModel[];
  damaged: number;
  unverified: number;
  offline: boolean;
}

export interface ModelsVerifyDependencies {
  cache?: Pick<ModelCache, "verify">;
}

// ─────────────────────────────────────────────────────────────────────────────
// Implementation
// ─────────────────────────────────────────────────────────────────────────────

/** Vectors made with a damaged embedding model cannot be reused. */
function repairSteps(
  model: ModelVerification,
  activeTypes: ReadonlyMap<string, ModelType>
): string[] {
  const active = activeTypes.get(model.uri);
  return [
    active
      ? `gno models pull --${active} --force`
      : `Delete ${model.path}; GNO downloads the model again when it is needed`,
    ...((active ?? model.type) === "embed"
      ? ["gno embed --new-partition"]
      : []),
  ];
}

export async function modelsVerify(
  options: ModelsVerifyOptions = {},
  deps: ModelsVerifyDependencies = {}
): Promise<ModelsVerifyResult> {
  const configResult = await loadConfig(options.configPath);
  const preset = getActivePreset(
    configResult.ok ? configResult.value : createDefaultConfig()
  );
  const activeTypes = new Map<string, ModelType>([
    [preset.gen, "gen"],
    [preset.expand ?? preset.gen, "expand"],
    [preset.rerank, "rerank"],
    [preset.embed, "embed"],
  ]);
  const { offline } = resolveDownloadPolicy(process.env, {
    offline: options.offline,
  });
  const cache = deps.cache ?? new ModelCache(getModelsCachePath());
  const checked = await cache.verify({ offline });
  const models = checked.map((model) =>
    model.status === "damaged"
      ? { ...model, repair: repairSteps(model, activeTypes) }
      : model
  );
  const count = (status: ModelVerification["status"]): number =>
    models.filter((model) => model.status === status).length;
  return {
    models,
    damaged: count("damaged"),
    unverified: count("unverified"),
    offline,
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// Formatting
// ─────────────────────────────────────────────────────────────────────────────

const STATUS_TEXT: Record<ModelVerification["status"], string> = {
  verified: "verified",
  outdated:
    "verified at download; Hugging Face now publishes a different version",
  damaged: "DAMAGED",
  unverified: "not verified",
  missing: "file missing; downloaded again when needed",
};

export function formatModelsVerify(
  result: ModelsVerifyResult,
  options: { json?: boolean } = {}
): string {
  if (options.json) return JSON.stringify(result, null, 2);
  if (!result.models.length) return "No downloaded models to verify.";
  const lines: string[] = [];
  for (const model of result.models) {
    lines.push(`${model.type}: ${STATUS_TEXT[model.status]}`, `  ${model.uri}`);
    if (model.status !== "damaged") continue;
    lines.push(`  SHA-256:   ${model.sha256 ?? "file cannot be read"}`);
    if (model.expected) lines.push(`  published: ${model.expected}`);
    lines.push(
      "  Repair:",
      ...(model.repair ?? []).map((step) => `    ${step}`)
    );
  }
  if (result.unverified) {
    lines.push(
      "",
      result.offline
        ? `${result.unverified} model(s) not verified: offline mode is on. Run again online.`
        : `${result.unverified} model(s) not verified: Hugging Face was not reachable or publishes no SHA-256 for them.`
    );
  }
  if (result.damaged) lines.push("", `${result.damaged} model(s) damaged.`);
  return lines.join("\n");
}
