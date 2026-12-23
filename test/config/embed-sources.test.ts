import { expect, test } from "bun:test";
// Bun has no OS/path equivalents.
import { homedir } from "node:os";
import { join } from "node:path";

import type { EmbedSourceConfig } from "../../src/config/embed-sources";

import { ConfigSchema } from "../../src/config/types";
import { resolveVectorSources } from "../../src/embed/vector-sources";

const parse = (embedSources: unknown) =>
  ConfigSchema.safeParse({ version: "1.0", embedSources });

test("accepts hosts, files and per-host settings", () => {
  expect(ConfigSchema.parse({ version: "1.0" }).embedSources).toBeUndefined();
  const sources: EmbedSourceConfig[] = [
    "desktop",
    "me@10.0.0.2",
    "~/shared/docs.gnovec",
    { host: "server", command: "~/bin/gno", index: "work" },
  ];
  expect(parse(sources).data?.embedSources).toEqual(sources);
});

test("refuses names ssh would read as options, and ambiguous files", () => {
  for (const source of [
    "",
    "none",
    "-oProxyCommand=true",
    "two words",
    "line\nbreak",
    "docs.gnovec",
    { host: "-F/tmp/config" },
    { host: "server", port: 22 },
    { command: "gno" },
  ])
    expect(parse([source]).success).toBe(false);
});

test("--from replaces the list and keeps the settings of a named entry", () => {
  const configured: EmbedSourceConfig[] = [
    "desktop",
    { host: "server", command: "~/bin/gno" },
    "~/docs.gnovec",
  ];
  const server = { kind: "ssh" as const, name: "server", command: "~/bin/gno" };
  expect(resolveVectorSources(undefined, configured)).toEqual([
    { kind: "ssh", name: "desktop" },
    server,
    {
      kind: "file",
      name: "~/docs.gnovec",
      path: join(homedir(), "docs.gnovec"),
    },
  ]);
  expect(resolveVectorSources(["laptop", "server"], configured)).toEqual([
    { kind: "ssh", name: "laptop" },
    server,
  ]);
  expect(resolveVectorSources(["none"], configured)).toEqual([]);
  expect(resolveVectorSources(undefined, undefined)).toEqual([]);
});
