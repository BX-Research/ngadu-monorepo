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

function request(token: string, fetcher: typeof fetch): Promise<Response> {
  return fetcher("/api/me", {
    headers: { Authorization: `Bearer ${token}` },
    cache: "no-store",
  });
}

export async function fetchProfile(
  getToken: (forceRefresh: boolean) => Promise<string>,
  fetcher: typeof fetch = fetch,
): Promise<Profile> {
  let response = await request(await getToken(false), fetcher);
  if (response.status === 401) {
    response = await request(await getToken(true), fetcher);
    if (response.status === 401) throw new ProfileUnauthorized();
  }
  if (!response.ok) throw new ProfileUnavailable();
  return response.json();
}
