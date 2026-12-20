import { afterEach, describe, expect, it, vi } from "vitest";

import {
  getOneTimeProduct,
  latestRegionsVersion,
  listSubscriptions,
  patchOneTimeProduct,
  patchSubscription,
} from "./play";

const BASE = "https://androidpublisher.googleapis.com/androidpublisher/v3/applications/com.example.app";

function stubFetch(...responses: Response[]) {
  const calls: { url: string; init: RequestInit }[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      const next = responses.shift();
      if (!next) throw new Error("unexpected call");
      return next;
    })
  );
  return calls;
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("Play pricing calls", () => {
  it("patches a subscription's base plans with the regions version", async () => {
    const calls = stubFetch(json({}));
    await patchSubscription("tok", "com.example.app", "premium_annual", { basePlans: [] }, "2025/03");
    expect(calls[0].url).toBe(
      `${BASE}/subscriptions/premium_annual?updateMask=basePlans&regionsVersion.version=2025%2F03`
    );
    expect(calls[0].init.method).toBe("PATCH");
    expect(calls[0].init.body).toBe('{"basePlans":[]}');
    expect((calls[0].init.headers as Record<string, string>).Authorization).toBe("Bearer tok");
  });

  it("reads a one-time product under oneTimeProducts but patches the lowercase route", async () => {
    const calls = stubFetch(json({ productId: "premium_lifetime" }), json({}));
    await getOneTimeProduct("tok", "com.example.app", "premium_lifetime");
    await patchOneTimeProduct("tok", "com.example.app", "premium_lifetime", {}, "2025/03");
    expect(calls[0].url).toBe(`${BASE}/oneTimeProducts/premium_lifetime`);
    expect(calls[1].url).toBe(
      `${BASE}/onetimeproducts/premium_lifetime?updateMask=purchaseOptions&regionsVersion.version=2025%2F03`
    );
  });

  it("reads the regions version from convertRegionPrices", async () => {
    const calls = stubFetch(json({ regionVersion: { version: "2025/03" } }));
    expect(await latestRegionsVersion("tok", "com.example.app")).toBe("2025/03");
    expect(calls[0].url).toBe(`${BASE}/pricing:convertRegionPrices`);
    expect(calls[0].init.body).toBe('{"price":{"currencyCode":"USD","units":"1"}}');
  });

  it("follows the pages of the subscription list", async () => {
    const calls = stubFetch(
      json({ subscriptions: [{ productId: "a" }], nextPageToken: "p2" }),
      json({ subscriptions: [{ productId: "b" }] })
    );
    const subs = await listSubscriptions("tok", "com.example.app");
    expect(subs.map((s) => s.productId)).toEqual(["a", "b"]);
    expect(calls[1].url).toBe(`${BASE}/subscriptions?pageSize=100&pageToken=p2`);
  });

  it("explains a 403 and quotes Google's answer", async () => {
    stubFetch(
      json({ error: { code: 403, status: "PERMISSION_DENIED", message: "The caller does not have permission" } }, 403)
    );
    const error = await patchSubscription("tok", "com.example.app", "p", {}, "v").catch((e: Error) => e);
    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toContain("Manage store presence");
    expect((error as Error).message).toContain("Google Play Android Developer API is not enabled");
    expect((error as Error).message).toContain("Google said: PERMISSION_DENIED: The caller does not have permission");
  });

  it("does not retry a write that reached Google", async () => {
    const calls = stubFetch(new Response("<html>Error 404</html>", { status: 404 }));
    const error = await patchOneTimeProduct("tok", "com.example.app", "p", {}, "v").catch((e: Error) => e);
    expect((error as Error).message).toContain("not found (404)");
    expect((error as Error).message).toContain("<html>Error 404</html>");
    expect(calls).toHaveLength(1);
  });
});
