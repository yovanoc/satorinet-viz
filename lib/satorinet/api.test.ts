import { strict as assert } from "node:assert";
import { createRequire, Module } from "node:module";
import { test } from "node:test";

const require = createRequire(import.meta.url);

test("optional live price makes one bounded attempt so it cannot hold the shared limiter", { timeout: 15_000 }, async (t) => {
  const mock = (id: string, exports: object) => {
    const path = require.resolve(id);
    const original = require.cache[path];
    require.cache[path] = Object.assign(new Module(path), { loaded: true, exports });
    t.after(() => { if (original) require.cache[path] = original; else delete require.cache[path]; });
  };
  let attempts = 0;
  // A stalled upstream: the request only ends when Ky's own timeout aborts it.
  const impitFetch = (input: Request) => {
    attempts++;
    return new Promise<Response>((_, reject) => {
      input.signal.addEventListener("abort", () => reject(input.signal.reason));
    });
  };
  mock("./transport", { impitFetch });
  mock("../redis", { redis: { get: async () => null, setex: async () => "OK" } });
  mock("next/cache", { cacheLife: () => {} });
  t.mock.method(console, "error", () => {});
  const { getSatoriPriceLive } = await import("./api");

  const started = Date.now();
  assert.equal(await getSatoriPriceLive(), null);
  const elapsed = Date.now() - started;
  assert.equal(attempts, 1, "no retries inside the limiter slot");
  assert.ok(elapsed >= 3_500 && elapsed < 6_000, `bounded by the 4s timeout, not 30s (took ${elapsed}ms)`);
});
