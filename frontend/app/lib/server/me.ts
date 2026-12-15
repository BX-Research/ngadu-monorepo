type Config = { origin?: string };

export async function serveMe(
  authorization: string | null,
  config: Config,
  fetcher: typeof fetch = fetch,
): Promise<Response> {
  const headers = { "Cache-Control": "no-store" };
  const fail = (status: number, error: string) => Response.json({ error }, { status, headers });

  const [scheme, token] = (authorization ?? "").trim().split(/\s+/, 2);
  if (!scheme || scheme.toLowerCase() !== "bearer" || !token) {
    return fail(401, "authentication required");
  }

  try {
    const origin = new URL(config.origin ?? "http://127.0.0.1:8080");
    if (
      origin.protocol !== "http:"
      || !["127.0.0.1", "[::1]"].includes(origin.hostname)
      || origin.username
      || origin.password
      || origin.pathname !== "/"
      || origin.search
      || origin.hash
    ) {
      return fail(503, "profile unavailable");
    }
    const response = await fetcher(new URL("/api/me", origin), {
      headers: { Authorization: `Bearer ${token}` },
      cache: "no-store",
      signal: AbortSignal.timeout(5000),
      redirect: "error",
    });
    if (response.status === 401) return fail(401, "authentication required");
    if (!response.ok) return fail(503, "profile unavailable");
    return Response.json(await response.json(), { headers });
  } catch {
    return fail(503, "profile unavailable");
  }
}
