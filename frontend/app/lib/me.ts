export type Profile = { id: string; display_name: string };

export class ProfileUnauthorized extends Error {
  constructor() {
    super("Profile session expired");
    this.name = "ProfileUnauthorized";
  }
}

export class ProfileUnavailable extends Error {
  constructor() {
    super("Profile unavailable");
    this.name = "ProfileUnavailable";
  }
}

function request(token: string, fetcher: typeof fetch, signal?: AbortSignal): Promise<Response> {
  return fetcher("/api/me", {
    headers: { Authorization: `Bearer ${token}` },
    cache: "no-store",
    signal,
  });
}

export async function fetchProfile(
  getToken: (forceRefresh: boolean) => Promise<string>,
  fetcher: typeof fetch = fetch,
  signal?: AbortSignal,
): Promise<Profile> {
  let response = await request(await getToken(false), fetcher, signal);
  if (response.status === 401) {
    signal?.throwIfAborted();
    response = await request(await getToken(true), fetcher, signal);
    if (response.status === 401) throw new ProfileUnauthorized();
  }
  if (response.status === 503) throw new ProfileUnavailable();
  if (!response.ok) throw new Error("Could not load profile");
  return response.json();
}
