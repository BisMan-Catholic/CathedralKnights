/** Tiny TTL cache for upstream feeds; serves the last good copy if the website is down. */
export function cachedFetch(ttlSeconds: number) {
  const store = new Map<string, { at: number; body: string }>();
  return async (url: string): Promise<string> => {
    const hit = store.get(url);
    if (hit && Date.now() - hit.at < ttlSeconds * 1000) return hit.body;
    try {
      const res = await fetch(url, { headers: { "user-agent": "CathedralKnightsApp/1.0" }, signal: AbortSignal.timeout(10_000) });
      if (!res.ok) throw new Error(`${url} -> ${res.status}`);
      const body = await res.text();
      store.set(url, { at: Date.now(), body });
      return body;
    } catch (e) {
      if (hit) return hit.body;
      throw e;
    }
  };
}
