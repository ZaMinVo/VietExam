import { describe, expect, it, vi } from "vitest";
import source from "../public/sw.js?raw";

const ORIGIN = "https://app.test";

type SwListener = (event: unknown) => void;

function createSwEnv() {
  const listeners: Record<string, SwListener> = {};
  const skipWaiting = vi.fn();
  const claim = vi.fn();
  const self = {
    location: { origin: ORIGIN },
    skipWaiting,
    clients: { claim },
    addEventListener: (name: string, fn: SwListener) => {
      listeners[name] = fn;
    },
  };
  const cache = {
    addAll: vi.fn(async () => undefined),
    match: vi.fn(async () => undefined),
    put: vi.fn(async () => undefined),
  };
  const caches = {
    open: vi.fn(async () => cache),
    match: vi.fn(async () => undefined),
    keys: vi.fn(async () => []),
    delete: vi.fn(async () => true),
  };
  const fetch = vi.fn(async () => ({ ok: true, type: "basic", status: 200, clone: () => ({}) }));
  const Request = class FakeRequest {
    constructor(public url: string, public init?: unknown) {}
  };
  new Function("self", "caches", "fetch", "Request", source)(self, caches, fetch, Request);
  return { listeners, skipWaiting, claim };
}

describe("service worker skipWaiting lifecycle", () => {
  it("does not call skipWaiting unconditionally during install", async () => {
    const { listeners, skipWaiting } = createSwEnv();
    let waited: Promise<unknown> | undefined;
    listeners.install!({ waitUntil: (p: Promise<unknown>) => (waited = p) });
    await waited;
    expect(skipWaiting).not.toHaveBeenCalled();
  });

  it("calls skipWaiting when receiving SKIP_WAITING message", () => {
    const { listeners, skipWaiting } = createSwEnv();
    expect(listeners.message).toBeTypeOf("function");
    listeners.message!({ data: { type: "SKIP_WAITING" } });
    expect(skipWaiting).toHaveBeenCalledTimes(1);
  });

  it("ignores unrelated messages", () => {
    const { listeners, skipWaiting } = createSwEnv();
    expect(listeners.message).toBeTypeOf("function");
    listeners.message!({ data: { type: "OTHER" } });
    listeners.message!({ data: null });
    listeners.message!({});
    expect(skipWaiting).not.toHaveBeenCalled();
  });
});
