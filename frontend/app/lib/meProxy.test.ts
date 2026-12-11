import { test } from "node:test";
import assert from "node:assert/strict";
import { serveMe } from "./server/me";

const profile = { id: "user-1", display_name: "Avery" };

test("profile proxy requires a bearer token", async () => {
  const neverFetch = (async () => {
    throw new Error("must not fetch");
  }) as typeof fetch;
  for (const authorization of [null, "", "Basic abc", "Bearer   "]) {
    const response = await serveMe(authorization, {}, neverFetch);
    assert.equal(response.status, 401, String(authorization));
    assert.equal((await response.text()).includes("secret-token"), false);
  }
});

test("profile proxy rejects invalid backend configuration", async () => {
  const neverFetch = (async () => {
    throw new Error("must not fetch");
  }) as typeof fetch;
  for (const origin of ["https://example.com", "http://127.0.0.1:8080/path", "http://user@127.0.0.1:8080"]) {
    const response = await serveMe("Bearer token", { origin }, neverFetch);
    assert.equal(response.status, 503, origin);
  }
});

test("profile proxy forwards only the token without caching", async () => {
  const fetcher = (async (input: RequestInfo | URL, options?: RequestInit) => {
    assert.equal(String(input), "http://127.0.0.1:8080/api/me");
    assert.equal(options?.cache, "no-store");
    assert.equal(options?.redirect, "error");
    assert.equal(new Headers(options?.headers).get("Authorization"), "Bearer token");
    return Response.json(profile);
  }) as typeof fetch;

  const response = await serveMe("Bearer token", {}, fetcher);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("Cache-Control"), "no-store");
  assert.deepEqual(await response.json(), profile);
});

test("profile proxy maps upstream failures without leaking details", async () => {
  const unauthorized = (async () => new Response("secret-token expired", { status: 401 })) as typeof fetch;
  const first = await serveMe("Bearer secret-token", {}, unauthorized);
  assert.equal(first.status, 401);
  assert.equal((await first.text()).includes("secret-token"), false);

  const failing = (async () => new Response("secret database details", { status: 500 })) as typeof fetch;
  const second = await serveMe("Bearer secret-token", {}, failing);
  assert.equal(second.status, 503);
  assert.equal((await second.text()).includes("secret"), false);
});
