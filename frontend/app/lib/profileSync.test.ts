import assert from "node:assert/strict";
import { afterEach, mock, test } from "node:test";
import { setImmediate } from "node:timers/promises";
import { fetchProfile, ProfileUnauthorized, ProfileUnavailable, type Profile } from "./me";
import { startProfileSync, type ProfileSyncState } from "./profileSync";

const profile = { id: "user-1", display_name: "Avery" };

function setup(load: (signal: AbortSignal) => Promise<Profile>) {
  mock.timers.enable({ apis: ["setTimeout"] });
  const page = Object.assign(new EventTarget(), { hidden: false });
  const states: ProfileSyncState[] = [];
  const sync = startProfileSync(load, (state) => states.push(state), page);
  return { ...sync, page, states };
}

afterEach(() => mock.timers.reset());

test("retries 503s through a long outage, then stops after provisioning", async () => {
  let calls = 0;
  const fetcher = (async () => {
    calls++;
    return calls === 9 ? Response.json(profile) : new Response(null, { status: 503 });
  }) as typeof fetch;
  const { states, retry } = setup((signal) => fetchProfile(async () => "token", fetcher, signal));
  await setImmediate();
  assert.equal(calls, 1);

  const delays = [1000, 2000, 4000, 8000, 16000, 60000, 60000, 60000];
  for (const [index, delay] of delays.entries()) {
    assert.equal(states.at(-1)?.status, "waiting");
    mock.timers.tick(delay - 1);
    await setImmediate();
    assert.equal(calls, index + 1);
    mock.timers.tick(1);
    await setImmediate();
    assert.equal(calls, index + 2);
  }
  assert.deepEqual(states.at(-1), { status: "ready", profile });
  retry();
  mock.timers.tick(120000);
  await setImmediate();
  assert.equal(calls, 9);
});

test("manual retry replaces the timer and ignores repeated clicks during a request", async () => {
  let calls = 0;
  const { states, retry } = setup(async () => {
    calls++;
    if (calls === 1) throw new TypeError("Failed to fetch");
    if (calls === 2) throw new ProfileUnavailable();
    return profile;
  });
  await setImmediate();
  retry();
  retry();
  assert.equal(states.at(-1)?.status, "retrying");
  await setImmediate();
  mock.timers.tick(1000);
  assert.equal(calls, 2);
  mock.timers.tick(1000);
  await setImmediate();
  assert.deepEqual(states.at(-1), { status: "ready", profile });
});

test("a due retry waits for visibility and is cancelled on sign-out", async () => {
  let calls = 0;
  const { page, cancel } = setup(async () => {
    calls++;
    throw new ProfileUnavailable();
  });
  await setImmediate();
  page.hidden = true;
  mock.timers.tick(120000);
  assert.equal(calls, 1);
  page.hidden = false;
  page.dispatchEvent(new Event("visibilitychange"));
  await setImmediate();
  assert.equal(calls, 2);
  page.hidden = true;
  mock.timers.tick(2000);
  cancel();
  page.hidden = false;
  page.dispatchEvent(new Event("visibilitychange"));
  mock.timers.tick(120000);
  assert.equal(calls, 2);
});

test("cancelling an old session aborts the request and ignores late results", async () => {
  for (const result of [profile, new ProfileUnauthorized(), new ProfileUnavailable()]) {
    let request: AbortSignal | undefined;
    const { cancel, states } = setup(async (signal) => {
      request = signal;
      if (result instanceof Error) throw result;
      return result;
    });
    cancel();
    assert.ok(request?.aborted);
    await setImmediate();
    mock.timers.tick(120000);
    assert.deepEqual(states, []);
    mock.timers.reset();
  }
});

test("a second 401 ends provisioning and other permanent errors require manual retry", async () => {
  for (const status of [401, 403]) {
    let calls = 0;
    const fetcher = (async () => {
      calls++;
      return new Response(null, { status });
    }) as typeof fetch;
    const { states, retry } = setup((signal) => fetchProfile(async () => "token", fetcher, signal));
    await setImmediate();
    mock.timers.tick(120000);
    await setImmediate();
    assert.deepEqual(states, [{ status: status === 401 ? "unauthorized" : "failed" }]);
    assert.equal(calls, status === 401 ? 2 : 1);
    retry();
    await setImmediate();
    assert.equal(calls, 2);
    mock.timers.reset();
  }
});
