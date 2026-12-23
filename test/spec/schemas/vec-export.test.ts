import { beforeAll, describe, expect, test } from "bun:test";

import { formatVecExport } from "../../../src/cli/commands/vec-export";
import { assertInvalid, assertValid, loadSchema } from "./validator";

const RECEIPT = {
  output: "/tmp/docs.gnovec",
  collections: ["docs"],
  partition: "a".repeat(64),
  model: "hf:org/model/model.gguf",
  dimensions: 1024,
  vectors: 1065,
  bytes: 4_396_634,
};

describe("vec-export schema", () => {
  let schema: object;

  beforeAll(async () => {
    schema = await loadSchema("vec-export");
  });

  test("accepts the printed receipt", () => {
    const json = JSON.parse(formatVecExport(RECEIPT, { json: true }));
    expect(json).toEqual(RECEIPT);
    expect(assertValid(json, schema)).toBe(true);
  });

  test("rejects a receipt without a collection or with another file type", () => {
    expect(assertInvalid({ ...RECEIPT, collections: [] }, schema)).toBe(true);
    expect(assertInvalid({ ...RECEIPT, output: "/tmp/x" }, schema)).toBe(true);
  });
});
