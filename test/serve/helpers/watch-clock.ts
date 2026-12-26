/** Virtual time for tests with a synthetic watchFactory and stubbed sync. */
import { afterEach, jest } from "bun:test";

import { CollectionWatchService } from "../../../src/serve/watch-service";
import { buildWatcherSnapshot } from "../../../src/serve/watch-snapshot";
import { safeRm } from "../../helpers/cleanup";

type WatchOptions = ConstructorParameters<typeof CollectionWatchService>[0];

export function useWatchClock() {
  const services: CollectionWatchService[] = [];
  let snapshots = 0;
  let blocked = 0;

  function useFakeTimers() {
    if (!jest.isFakeTimers()) jest.useFakeTimers();
  }

  function restore() {
    jest.useRealTimers();
    services.length = 0;
  }
  afterEach(restore);

  async function cleanup(...paths: string[]) {
    // Windows removal retries need real timers, even when an assertion failed.
    restore();
    for (const path of paths) await safeRm(path);
  }

  function create(options: WatchOptions) {
    useFakeTimers();
    const build = options.buildSnapshot ?? buildWatcherSnapshot;
    const service = new CollectionWatchService({
      ...options,
      buildSnapshot: async (root, config) => {
        snapshots++;
        try {
          return await build(root, config);
        } finally {
          snapshots--;
        }
      },
    });
    services.push(service);
    return service;
  }

  // A test can hold a sync or snapshot open across a timer boundary.
  // Keep waiting for any other real work while that gate is closed.
  async function gate(promise: Promise<void>) {
    blocked++;
    try {
      await promise;
    } finally {
      blocked--;
    }
  }

  async function settle() {
    // Yield to real fixture I/O before advancing past the next deadline.
    let pending: number;
    do {
      await new Promise<void>((resolve) => setImmediate(resolve));
      pending = snapshots;
      for (const service of services) {
        pending += service.getState().syncingCollections.length;
      }
    } while (pending > blocked);
  }

  async function advance(ms: number) {
    await settle();
    for (let elapsed = 0; elapsed < ms; elapsed++) {
      if (jest.getTimerCount() === 0) {
        jest.advanceTimersByTime(ms - elapsed);
        return;
      }
      jest.advanceTimersByTime(1);
      await settle();
    }
  }

  return { advance, cleanup, create, gate, useFakeTimers };
}
