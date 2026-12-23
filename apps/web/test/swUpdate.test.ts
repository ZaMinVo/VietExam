import { describe, expect, it } from "vitest";
import source from "../public/sw.js?raw";

const ORIGIN = "https://app.test";

interface Reply {
  body: string;
  status: number;
}

/** Runs sw.js against fake globals; `network` is null when offline. */
function load(network: Reply | null) {
  const listeners: Record<string, (event: unknown) => void> = {};
  const self = {
    location: { origin: ORIGIN },
    clients: { claim: async () => {} },
    addEventListener: (n: string, f: (e: unknown) => void) => (listeners[n] = f),
  };
  const old: Reply = { body: "cached", status: 200 };
  const deleted: string[] = [];
  const caches = {
    match: async () => old,
    open: async () => ({ match: async () => old, put: async () => {} }),
    keys: async () => ["vietexam-teacher-shell-v2", "vietexam-teacher-shell-__BUILD_ID__", "other-app"],
    delete: async (k: string) => void deleted.push(k),
  };
  const fetch = async () => {
    if (!network) throw new TypeError("offline");
    return network;
  };
  new Function("self", "caches", "fetch", source)(self, caches, fetch);
  return { listeners, deleted };
}

async function navigate(network: Reply | null, path = "/") {
  const { listeners } = load(network);
  let reply: Promise<Reply> | undefined;
  listeners.fetch!({
    request: { method: "GET", url: ORIGIN + path, mode: "navigate" },
    respondWith: (p: Promise<Reply>) => (reply = p),
  });
  return (await reply!).body;
}

describe("service worker updates", () => {
  it.each(["/", "/index.html"])("takes %s from the network when online", async (path) => {
    expect(await navigate({ body: "new", status: 200 }, path)).toBe("new");
  });

  it("falls back to the cache when offline", async () => {
    expect(await navigate(null)).toBe("cached");
  });

  it("falls back to the cache on a server error", async () => {
    expect(await navigate({ body: "bad gateway", status: 502 })).toBe("cached");
  });

  it("deletes its older caches on activate, and only its own", async () => {
    const { listeners, deleted } = load(null);
    let done: Promise<unknown> | undefined;
    listeners.activate!({ waitUntil: (p: Promise<unknown>) => (done = p) });
    await done;
    expect(deleted).toEqual(["vietexam-teacher-shell-v2"]);
  });
});
