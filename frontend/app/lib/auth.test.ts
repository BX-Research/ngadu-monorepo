import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { readFirebaseConfig } from "./firebaseConfig";
import { authErrorMessage } from "./authErrors";
import { fetchProfile, ProfileUnauthorized, ProfileUnavailable } from "./me";

const env = {
  NEXT_PUBLIC_FIREBASE_API_KEY: " key ",
  NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN: " demo.firebaseapp.com ",
  NEXT_PUBLIC_FIREBASE_PROJECT_ID: " demo-ngadu ",
  NEXT_PUBLIC_FIREBASE_APP_ID: " app-id ",
};

test("Firebase config uses literal public env references for Next inlining", () => {
  const source = readFileSync(new URL("./firebaseConfig.ts", import.meta.url), "utf8");
  for (const key of [
    "NEXT_PUBLIC_FIREBASE_API_KEY",
    "NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN",
    "NEXT_PUBLIC_FIREBASE_PROJECT_ID",
    "NEXT_PUBLIC_FIREBASE_APP_ID",
    "NEXT_PUBLIC_FIREBASE_AUTH_EMULATOR_HOST",
  ]) {
    assert.match(source, new RegExp(`process\\.env\\.${key}`), key);
  }
});

test("Firebase config requires the public web settings", () => {
  assert.deepEqual(readFirebaseConfig(env), {
    apiKey: "key",
    authDomain: "demo.firebaseapp.com",
    projectId: "demo-ngadu",
    appId: "app-id",
    emulatorHost: null,
  });
  assert.equal(
    readFirebaseConfig({ ...env, NEXT_PUBLIC_FIREBASE_AUTH_EMULATOR_HOST: " 127.0.0.1:9099 " })?.emulatorHost,
    "127.0.0.1:9099",
  );
  for (const key of Object.keys(env)) {
    assert.equal(readFirebaseConfig({ ...env, [key]: "  " }), null, key);
  }
  assert.equal(readFirebaseConfig({}), null);
});

test("auth errors are friendly and distinct", () => {
  const codes = [
    "auth/popup-closed-by-user",
    "auth/popup-blocked",
    "auth/unauthorized-domain",
    "auth/operation-not-allowed",
    "auth/network-request-failed",
  ];
  const messages = codes.map((code) => authErrorMessage(code));
  assert.equal(new Set(messages).size, messages.length);
  assert.ok(messages.every((message) => message.length > 0));
  assert.match(authErrorMessage("auth/something-else"), /try again/i);
  assert.match(authErrorMessage(undefined), /try again/i);
});

test("layout renders children unconditionally and only login and leaderboard are public", () => {
  const layoutSource = readFileSync(new URL("../layout.tsx", import.meta.url), "utf8");
  assert.doesNotMatch(layoutSource, /AuthGuard/);

  const appDir = new URL("../", import.meta.url);
  const pages: string[] = [];
  function walk(dir: URL, prefix = "") {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.isDirectory()) {
        walk(new URL(`${entry.name}/`, dir), `${prefix}${entry.name}/`);
      } else if (entry.name === "page.tsx") {
        pages.push(`${prefix}${entry.name}`);
      }
    }
  }
  walk(appDir);

  const publicPages = new Set(["login/page.tsx", "leaderboard/page.tsx"]);
  assert.ok(pages.length > publicPages.size);
  for (const page of pages) {
    const source = readFileSync(new URL(`../${page}`, import.meta.url), "utf8");
    if (publicPages.has(page)) {
      assert.doesNotMatch(source, /<AuthGuard>/, page);
    } else {
      assert.match(source, /<AuthGuard>/, page);
    }
  }
});

test("fetchProfile sends a token and refreshes once after a 401", async () => {
  const requests: Array<{ token: string | null; cache: RequestCache | undefined }> = [];
  let calls = 0;
  const fetcher = (async (_input: RequestInfo | URL, init?: RequestInit) => {
    calls++;
    const headers = new Headers(init?.headers);
    requests.push({ token: headers.get("Authorization"), cache: init?.cache });
    if (calls === 1) return new Response("unauthorized", { status: 401 });
    return Response.json({ id: "user-1", display_name: "Avery" });
  }) as typeof fetch;
  const tokenCalls: boolean[] = [];
  const profile = await fetchProfile(async (force) => {
    tokenCalls.push(force);
    return force ? "refreshed" : "stale";
  }, fetcher);

  assert.deepEqual(profile, { id: "user-1", display_name: "Avery" });
  assert.deepEqual(tokenCalls, [false, true]);
  assert.deepEqual(requests, [
    { token: "Bearer stale", cache: "no-store" },
    { token: "Bearer refreshed", cache: "no-store" },
  ]);
});

test("fetchProfile rejects a second 401 and unavailable responses", async () => {
  const unauthorized = (async () => new Response("no", { status: 401 })) as typeof fetch;
  await assert.rejects(
    fetchProfile(async () => "token", unauthorized),
    (error) => error instanceof ProfileUnauthorized,
  );

  const unavailable = (async () => new Response("no", { status: 503 })) as typeof fetch;
  await assert.rejects(
    fetchProfile(async () => "token", unavailable),
    (error) => error instanceof ProfileUnavailable,
  );
});
