/** The format shared by `gno vec export` files and SSH replies. */

import { expect, test } from "bun:test";

import {
  encodeEnd,
  encodeHeader,
  encodeRecords,
  encodeRequest,
  parseRequest,
  VectorExportReader,
} from "../../src/embed/vector-exchange";

const HASH = "ab".repeat(32);
const PARTITION = { id: "p1", model: "m", dimensions: 2 };
const VECTOR = new Float32Array([0.6, 0.8]);
const REPLY = Buffer.concat([
  encodeHeader({ partition: PARTITION, modelSha256: "c".repeat(64) }),
  encodeRecords([
    { input_hash: HASH, embedding: new Uint8Array(VECTOR.buffer) },
  ]),
  encodeEnd(),
]);

/** A stream in pieces of `size` bytes that ends, or stays open and silent. */
function reader(bytes: Uint8Array, size = bytes.length, open = false) {
  return new VectorExportReader(
    new ReadableStream<Uint8Array>({
      start(controller) {
        for (let at = 0; at < bytes.length; at += size)
          controller.enqueue(bytes.slice(at, at + size));
        if (!open) controller.close();
      },
    }),
    50
  );
}

test("a reply survives any split and text the shell printed before it", async () => {
  const noisy = Buffer.concat([Buffer.from("Welcome\nGNOVEC\n"), REPLY]);
  for (const size of [1, 7, noisy.length]) {
    const reply = reader(noisy, size);
    expect(await reply.header()).toEqual({
      partition: PARTITION,
      modelSha256: "c".repeat(64),
    });
    expect(await reply.next()).toEqual({ hash: HASH, vector: VECTOR });
    expect(await reply.next()).toBe("end");
  }
});

test("a reply cut anywhere never looks complete", async () => {
  for (let length = 0; length < REPLY.length; length++) {
    const reply = reader(REPLY.subarray(0, length));
    let last: unknown = await reply.header();
    while (last !== undefined && last !== "end") last = await reply.next();
    expect(last).toBeUndefined();
  }
});

const failure = (reply: VectorExportReader) =>
  reply.header().then(
    () => "accepted",
    (cause: Error) => cause.message
  );

test("a silent source is given up", async () => {
  const silent = reader(REPLY.subarray(0, 20), 20, true);
  expect(await failure(silent)).toBe("no data for 0.05 s");
});

test("replies that are not vector exports are refused", async () => {
  const brace = REPLY.indexOf("{");
  const header = (value: unknown) =>
    Buffer.concat([
      REPLY.subarray(0, brace),
      Buffer.from(`${JSON.stringify(value)}\n`),
    ]);
  for (const [bytes, reason] of [
    [Buffer.alloc(3 * 1024 * 1024, "x"), "not a vector export"],
    [header({ version: 2, partition: null }), "newer GNO"],
    [
      header({ version: 1, partition: { ...PARTITION, dimensions: -1 } }),
      "malformed",
    ],
    [
      Buffer.concat([REPLY.subarray(0, brace), REPLY.subarray(brace + 1)]),
      "malformed",
    ],
  ] as const)
    expect(await failure(reader(bytes, 64 * 1024))).toContain(reason);
});

test("requests round-trip and refuse anything but hashes", () => {
  const request = { partition: "p1", model: "m", hashes: [HASH] };
  const text = Buffer.from(encodeRequest(request)).toString();
  expect(parseRequest(text)).toEqual(request);
  for (const bad of ["", "{}", "[]", `${text}not a hash\n`, "null"])
    expect(() => parseRequest(bad)).toThrow();
  expect(() => parseRequest(text.replace("1", "2"))).toThrow("too old");
});
