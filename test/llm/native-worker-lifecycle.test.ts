import { afterEach, expect, test } from "bun:test";
// Bun has no temporary-directory creation or realpath API.
import { mkdtemp, realpath } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
// node:url — file URL conversion has no Bun equivalent.
import { fileURLToPath } from "node:url";

import { withBackgroundInference } from "../../src/llm/inference-scope";
import { NativeWorkerClient } from "../../src/llm/native-worker/client";
import {
  frameNativeMessage,
  NativeFrameDecoder,
} from "../../src/llm/native-worker/protocol";
import {
  nativeWorkerEnvironment,
  NativeRegistrationSchema,
  NativeRuntimeConfigSchema,
} from "../../src/llm/native-worker/runtime-config";

const clients: NativeWorkerClient[] = [];
const root = await realpath(
  await mkdtemp(join(tmpdir(), "gno-native-runtime-"))
);
const fixture = join(root, "fake.ts");

test("native environment retains only canonical CUDA directory and control sizes are bounded", () => {
  const previous = process.env.CUDA_PATH;
  try {
    process.env.CUDA_PATH = root;
    expect(nativeWorkerEnvironment().CUDA_PATH).toBe(root);
    expect(nativeWorkerEnvironment().HOME).toBeUndefined();
    expect(nativeWorkerEnvironment().GNO_LLAMA_BUILD).toBe("never");
    process.env.CUDA_PATH = "relative";
    expect(nativeWorkerEnvironment().CUDA_PATH).toBeUndefined();
  } finally {
    if (previous === undefined) delete process.env.CUDA_PATH;
    else process.env.CUDA_PATH = previous;
  }
  const model = {
    id: "large",
    type: "embed",
    modelUri: "x".repeat(16384),
    path: "/approved.gguf",
  };
  expect(NativeRegistrationSchema.safeParse({ register: model }).success).toBe(
    false
  );
  expect(
    NativeRuntimeConfigSchema.safeParse({
      generation: 1,
      models: [model],
      loadTimeout: 1000,
      inferenceTimeout: 1000,
    }).success
  ).toBe(false);
});
const protocol = new URL(
  "../../src/llm/native-worker/protocol.ts",
  import.meta.url
).href;
await Bun.write(
  fixture,
  `
import {NativeFrameDecoder,frameNativeMessage} from ${JSON.stringify(protocol)};
const config=JSON.parse(process.argv[2]);
const decoder=new NativeFrameDecoder(config.generation);
let timer;
let hanging=false;
process.on('disconnect',()=>process.exit(0));
process.on('message',async message=>{
 if(message==='shutdown') process.exit(0);
 if(message?.cancel){ if (message.cancel && hanging) process.exit(0); return; }
 if(message?.register){config.models.push(message.register);return;}
 if(message?.ack){clearTimeout(timer);timer=setTimeout(()=>process.send('idle'),config.warmModelTtl);return;}
 clearTimeout(timer);
 const request=decoder.push(message);if(!request)return;
 console.log('native stdout is not protocol');
 if(request.text==='crash')process.exit(42);
 if(request.text==='hang'){hanging=true;process.send({version:1,generation:request.generation,requestId:request.requestId,executionStarted:true});return;}
 if(request.text==='malformed'){process.send('broken');return;}
 await Bun.sleep(5);
 const value=request.op==='init'?{structuredOutput:'none'}:request.op==='dispose'?null:request.op==='embedBatch'?request.texts.map(t=>[t.length]):[request.text.length];
 for(const frame of frameNativeMessage({version:1,generation:request.generation,requestId:request.requestId,op:request.op,result:{ok:true,value}}))process.send(frame);
});
setTimeout(()=>process.send('ready'),20);
`
);

function client(inferenceTimeout = 1000): NativeWorkerClient {
  const value = new NativeWorkerClient({
    models: [
      {
        id: "embed",
        type: "embed",
        modelUri: "file:/approved.gguf",
        path: "/approved.gguf",
      },
    ],
    loadTimeout: 1000,
    inferenceTimeout,
    warmModelTtl: 30,
    entryPath: fixture,
  });
  clients.push(value);
  return value;
}
afterEach(async () => {
  await Promise.all(clients.splice(0).map((value) => value.dispose()));
});

test("real child startup is shared, queue bounded, batches ordered and stdout isolated", async () => {
  const owner = client();
  const calls = Array.from({ length: 65 }, (_, i) =>
    owner.request({ op: "embed", modelId: "embed", text: "x".repeat(i + 1) })
  );
  const excess = await owner.request({
    op: "embed",
    modelId: "embed",
    text: "overload",
  });
  expect(excess).toMatchObject({
    ok: false,
    error: { message: "Native worker failure: overloaded" },
  });
  const results = await Promise.all(calls);
  expect(results).toEqual(
    Array.from({ length: 65 }, (_, i) => ({ ok: true, value: [i + 1] }))
  );
  expect(owner.currentGeneration).toBe(1);
  expect(
    await owner.request({
      op: "embedBatch",
      modelId: "embed",
      texts: ["β", "hello", ""],
    })
  ).toEqual({ ok: true, value: [[1], [5], [0]] });
});

test("shared native queue serves foreground first and background after at most eight completions", async () => {
  const owner = client();
  const order: string[] = [];
  const call = (name: string) =>
    owner
      .request({ op: "embed", modelId: "embed", text: name })
      .then((result) => {
        expect(result.ok).toBe(true);
        order.push(name);
      });
  const background = Array.from({ length: 3 }, (_, i) =>
    withBackgroundInference(() => call(`b${i}`))
  );
  const foreground = Array.from({ length: 20 }, (_, i) => call(`f${i}`));
  await Promise.all([...background, ...foreground]);
  expect(order).toEqual([
    ...Array.from({ length: 8 }, (_, i) => `f${i}`),
    "b0",
    ...Array.from({ length: 8 }, (_, i) => `f${i + 8}`),
    "b1",
    ...Array.from({ length: 4 }, (_, i) => `f${i + 16}`),
    "b2",
  ]);
  expect(owner.currentGeneration).toBe(1);
});

test("foreground metadata earns no fairness credit and background metadata cannot pay inference debt", async () => {
  const owner = client();
  const order: string[] = [];
  const inference = (name: string) =>
    owner
      .request({ op: "embed", modelId: "embed", text: name })
      .then((result) => {
        expect(result.ok).toBe(true);
        order.push(name);
      });
  const metadata = (op: "init" | "dispose", name: string) =>
    owner.request({ op, modelId: "embed" }).then((result) => {
      expect(result.ok).toBe(true);
      order.push(name);
    });
  const background = [
    withBackgroundInference(() => metadata("init", "b-init")),
    withBackgroundInference(() => metadata("dispose", "b-dispose")),
    withBackgroundInference(() => inference("b-inference")),
  ];
  const foreground = [
    metadata("init", "f-init"),
    metadata("dispose", "f-dispose"),
    ...Array.from({ length: 9 }, (_, i) => inference(`f${i}`)),
  ];
  await Promise.all([...background, ...foreground]);
  expect(order).toEqual([
    "f-init",
    "f-dispose",
    ...Array.from({ length: 8 }, (_, i) => `f${i}`),
    "b-init",
    "b-dispose",
    "b-inference",
    "f8",
  ]);
});

test("earned background inference service survives an asynchronous preparation gap", async () => {
  const owner = client();
  const call = (text: string) =>
    owner.request({ op: "embed", modelId: "embed", text });
  const metadata = withBackgroundInference(() =>
    owner.request({ op: "init", modelId: "embed" })
  );
  const foreground = Array.from({ length: 8 }, (_, i) => call(`f${i}`));
  expect((await metadata).ok).toBe(true);
  await Promise.all(foreground);
  // No background request is queued while its caller prepares the partition.
  expect((await call("during preparation")).ok).toBe(true);
  const order: string[] = [];
  const active = call("active").then(() => order.push("active"));
  const next = call("next foreground").then(() =>
    order.push("next foreground")
  );
  const batch = withBackgroundInference(() => call("background batch")).then(
    () => order.push("background batch")
  );
  await Promise.all([active, next, batch]);
  expect(order).toEqual(["active", "background batch", "next foreground"]);
});

test("queued cancellation before child readiness consumes no background fairness credit", async () => {
  const owner = client();
  const order: string[] = [];
  const controller = new AbortController();
  const canceled = owner.request(
    { op: "embed", modelId: "embed", text: "cancel" },
    undefined,
    { signal: controller.signal }
  );
  const call = (text: string) =>
    owner.request({ op: "embed", modelId: "embed", text }).then((result) => {
      expect(result.ok).toBe(true);
      order.push(text);
    });
  const background = withBackgroundInference(() => call("background"));
  const foreground = Array.from({ length: 9 }, (_, i) => call(`f${i}`));
  await Bun.sleep(1);
  controller.abort();
  expect((await canceled).ok).toBe(false);
  await Promise.all([background, ...foreground]);
  expect(order).toEqual([
    ...Array.from({ length: 8 }, (_, i) => `f${i}`),
    "background",
    "f8",
  ]);
});

test.each(["crash", "malformed", "hang"])(
  "real child %s fails pending calls once and next generation recovers",
  async (text) => {
    const owner = client(10);
    const results = await Promise.all([
      owner.request({ op: "embed", modelId: "embed", text }),
      owner.request({ op: "embed", modelId: "embed", text: "queued" }),
    ]);
    expect(results.every((result) => !result.ok)).toBe(true);
    expect(
      await owner.request({ op: "embed", modelId: "embed", text: "next" })
    ).toEqual({ ok: true, value: [4] });
    expect(owner.currentGeneration).toBe(2);
  }
);

test("idle retirement reaps process and reacquires; shutdown during startup settles admission", async () => {
  const owner = client();
  expect(
    (await owner.request({ op: "embed", modelId: "embed", text: "first" })).ok
  ).toBe(true);
  await Bun.sleep(100);
  expect(owner.processId).toBeUndefined();
  expect(
    (await owner.request({ op: "embed", modelId: "embed", text: "second" })).ok
  ).toBe(true);
  expect(owner.currentGeneration).toBe(2);
  const starting = client();
  const request = starting.request({
    op: "embed",
    modelId: "embed",
    text: "cancelled",
  });
  await starting.dispose();
  expect((await request).ok).toBe(false);
  expect(starting.processId).toBeUndefined();
});

test("approved role additions reuse child; same identity replacement drains and restarts", async () => {
  const owner = client();
  await owner.request({ op: "embed", modelId: "embed", text: "warm" });
  const firstPid = owner.processId;
  await owner.registerModel({
    id: "second",
    type: "embed",
    modelUri: "file:/second.gguf",
    path: "/second.gguf",
  });
  expect(
    await owner.request({ op: "embed", modelId: "second", text: "two" })
  ).toEqual({ ok: true, value: [3] });
  expect(owner.processId).toBe(firstPid);
  const pending = owner.request({
    op: "embed",
    modelId: "embed",
    text: "drain",
  });
  await owner.registerModel({
    id: "embed",
    type: "embed",
    modelUri: "file:/replacement.gguf",
    path: "/replacement.gguf",
  });
  expect((await pending).ok).toBe(true);
  expect(
    (await owner.request({ op: "embed", modelId: "embed", text: "new" })).ok
  ).toBe(true);
  expect(owner.currentGeneration).toBe(2);
  expect(() =>
    owner.registerModel({
      id: "invalid",
      type: "embed",
      modelUri: "file:relative",
      path: "relative",
    })
  ).toThrow();
});

test("a worker that cannot start reports why, not only that it exited", async () => {
  // An oversized bootstrap fails before spawn, as any host-side start error.
  const owner = new NativeWorkerClient({
    models: [
      {
        id: "embed",
        type: "embed",
        modelUri: `file:/${"x".repeat(16_384)}.gguf`,
        path: "/approved.gguf",
      },
    ],
    loadTimeout: 1000,
    inferenceTimeout: 1000,
    entryPath: fixture,
  });
  clients.push(owner);
  const result = await owner.request({
    op: "embed",
    modelId: "embed",
    text: "x",
  });
  expect(result.ok).toBe(false);
  if (result.ok) return;
  expect(result.error.code).toBe("INFERENCE_FAILED");
  expect(result.error.message).toStartWith(
    "Native worker failure: exited (ZodError: "
  );
  expect(result.error.message).toContain(
    "Native bootstrap exceeds control capacity"
  );
  expect(owner.processId).toBeUndefined();
});

test("startup timeout kills its actual child and settles the waiting request", async () => {
  const entryPath = join(root, "never-ready.ts");
  await Bun.write(
    entryPath,
    "process.on('message', () => {}); process.on('disconnect', () => process.exit(0));"
  );
  const owner = new NativeWorkerClient({
    models: [
      {
        id: "embed",
        type: "embed",
        modelUri: "file:/approved.gguf",
        path: "/approved.gguf",
      },
    ],
    loadTimeout: 30,
    inferenceTimeout: 30,
    entryPath,
  });
  clients.push(owner);
  expect(
    await owner.request({ op: "embed", modelId: "embed", text: "waiting" })
  ).toMatchObject({ ok: false, error: { code: "TIMEOUT" } });
  await owner.dispose();
  expect(owner.processId).toBeUndefined();
});

test("production entry holds pending delivery, metadata does not renew TTL, parent IPC EOF exits", async () => {
  const path = join(root, "model.gguf");
  await Bun.write(path, "No native load: metadata-only generation init");
  const config = {
    generation: 1,
    models: [{ id: "gen", type: "gen", modelUri: `file:${path}`, path }],
    loadTimeout: 1000,
    inferenceTimeout: 1000,
    warmModelTtl: 40,
  };
  const messages: unknown[] = [];
  const decoder = new NativeFrameDecoder(1);
  const child = Bun.spawn({
    cmd: [
      process.execPath,
      "--no-env-file",
      fileURLToPath(
        new URL("../../src/llm/native-worker/entry.ts", import.meta.url)
      ),
      JSON.stringify(config),
    ],
    env: nativeWorkerEnvironment(),
    stdout: "ignore",
    stderr: "pipe",
    stdin: "ignore",
    serialization: "advanced",
    ipc(message) {
      messages.push(
        message instanceof Uint8Array ? decoder.push(message) : message
      );
    },
  });
  async function waitFor(check: () => boolean): Promise<void> {
    const deadline = Date.now() + 2000;
    while (!check() && Date.now() < deadline) await Bun.sleep(5);
    expect(check()).toBe(true);
  }
  try {
    await waitFor(() => messages.includes("ready"));
    for (const frame of frameNativeMessage({
      version: 1,
      generation: 1,
      requestId: 1,
      modelId: "gen",
      op: "init",
    }))
      child.send(frame);
    const isResult = (message: unknown): boolean =>
      typeof message === "object" && message !== null && "result" in message;
    await waitFor(() => messages.some(isResult));
    // On a slow machine the worker may propose idle before the request arrives.
    const idleSinceResult = (): boolean =>
      messages.slice(messages.findIndex(isResult)).includes("idle");
    await Bun.sleep(70);
    expect(idleSinceResult()).toBe(false);
    child.send({ ack: 1 });
    await waitFor(idleSinceResult);
    // An idle proposal alone never exits: parent must confirm no waiting callers.
    expect(child.exitCode).toBeNull();
    child.disconnect();
    expect(await child.exited).toBe(0);
  } finally {
    child.kill("SIGKILL");
    await child.exited;
  }
});
