import { describe, expect, it } from "vitest";
import source from "../public/sw.js?raw";

const ORIGIN = "https://app.test";

/** Runs sw.js against fake globals and reports what one GET wrote to the cache. */
async function get(path: string, mode = "cors") {
  const listeners: Record<string, (event: unknown) => void> = {};
  const stored: string[] = [];
  const self = { location: { origin: ORIGIN }, addEventListener: (n: string, f: (e: unknown) => void) => (listeners[n] = f) };
  const caches = {
    match: async () => undefined,
    open: async () => ({ put: async (r: { url: string }) => void stored.push(r.url) }),
  };
  const fetch = async () => ({ ok: true, type: "basic", clone: () => ({}) });
  new Function("self", "caches", "fetch", source)(self, caches, fetch);
  let reply: Promise<unknown> | undefined;
  listeners.fetch!({ request: { method: "GET", url: ORIGIN + path, mode }, respondWith: (p: Promise<unknown>) => (reply = p) });
  await reply;
  await new Promise((done) => setTimeout(done));
  return stored;
}

describe("service worker cache scope", () => {
  it.each(["/api/submissions?student_code=HS01", "/relay/answers", "/assets/x.js?student_code=HS01"])(
    "does not store %s",
    async (path) => expect(await get(path)).toEqual([]),
  );

  it("does not store a navigation URL", async () => {
    expect(await get("/?student_code=HS01", "navigate")).toEqual([]);
  });

  it("still stores a build asset", async () => {
    expect(await get("/assets/index-abc.js")).toEqual([`${ORIGIN}/assets/index-abc.js`]);
  });
});

describe("service worker navigation resilience", () => {
  it("falls back to cached index.html when navigation fetch hangs (blackhole)", async () => {
    const listeners: Record<string, (event: unknown) => void> = {};
    const cachedHtml = { ok: true, status: 200, text: async () => "<html>cached</html>" };
    const self = { location: { origin: ORIGIN }, addEventListener: (n: string, f: (e: unknown) => void) => (listeners[n] = f) };
    const caches = {
      match: async () => undefined,
      open: async () => ({ match: async (p: string) => (p === "/index.html" ? cachedHtml : undefined), put: async () => {} }),
    };
    const hangingFetch = (_req: unknown, init?: { signal?: AbortSignal }) =>
      new Promise((_, reject) => {
        init?.signal?.addEventListener("abort", () => reject(new Error("aborted")));
      });
    new Function("self", "caches", "fetch", source)(self, caches, hangingFetch);
    let reply: Promise<unknown> | undefined;
    listeners.fetch!({
      request: { method: "GET", url: `${ORIGIN}/`, mode: "navigate" },
      respondWith: (p: Promise<unknown>) => (reply = p),
    });
    expect(await reply).toBe(cachedHtml);
  });

  it("never resolves undefined when cache is missing index.html", async () => {
    const listeners: Record<string, (event: unknown) => void> = {};
    const self = { location: { origin: ORIGIN }, addEventListener: (n: string, f: (e: unknown) => void) => (listeners[n] = f) };
    const caches = {
      match: async () => undefined,
      open: async () => ({ match: async () => undefined, put: async () => {} }),
    };
    const failFetch = async () => {
      throw new Error("offline");
    };
    new Function("self", "caches", "fetch", source)(self, caches, failFetch);
    let reply: Promise<unknown> | undefined;
    listeners.fetch!({
      request: { method: "GET", url: `${ORIGIN}/`, mode: "navigate" },
      respondWith: (p: Promise<unknown>) => (reply = p),
    });
    const res = (await reply) as { type?: string };
    expect(res).toBeDefined();
    expect(res.type).toBe("error");
  });
});
