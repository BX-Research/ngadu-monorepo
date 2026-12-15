import { ProfileUnauthorized, ProfileUnavailable, type Profile } from "./me";

const retryDelays = [1000, 2000, 4000, 8000, 16000];

export type ProfileSyncState =
  | { status: "ready"; profile: Profile }
  | { status: "waiting" | "retrying" | "failed" | "unauthorized" };

function isTransient(error: unknown) {
  return error instanceof ProfileUnavailable
    || error instanceof TypeError // Browser fetch rejects with TypeError on network failure.
    || (error instanceof Error && "code" in error && error.code === "auth/network-request-failed");
}

// One sync per signed-in session. Manual and scheduled retries share a single pending attempt.
export function startProfileSync(
  load: (signal: AbortSignal) => Promise<Profile>,
  onChange: (state: ProfileSyncState) => void,
  page: Pick<Document, "hidden" | "addEventListener" | "removeEventListener"> = document,
) {
  const controller = new AbortController();
  const { signal } = controller;
  let failures = 0;
  let waiting = false;
  let timer: ReturnType<typeof setTimeout> | undefined;

  function clearPending() {
    waiting = false;
    clearTimeout(timer);
    page.removeEventListener("visibilitychange", retry);
  }

  function retry() {
    if (!waiting || signal.aborted) return;
    if (page.hidden) {
      page.addEventListener("visibilitychange", retry);
      return;
    }
    clearPending();
    onChange({ status: "retrying" });
    void attempt();
  }

  async function attempt() {
    let profile: Profile;
    try {
      profile = await load(signal);
    } catch (error) {
      if (signal.aborted) return;
      if (error instanceof ProfileUnauthorized) {
        onChange({ status: "unauthorized" });
        return;
      }
      waiting = true;
      if (isTransient(error)) {
        timer = setTimeout(retry, retryDelays[failures++] ?? 60000);
        onChange({ status: "waiting" });
      } else {
        onChange({ status: "failed" });
      }
      return;
    }
    if (!signal.aborted) onChange({ status: "ready", profile });
  }

  void attempt();
  return {
    retry,
    cancel() {
      controller.abort();
      clearPending();
    },
  };
}
