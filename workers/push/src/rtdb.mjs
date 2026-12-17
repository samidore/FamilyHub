/** Minimal Firebase Realtime Database REST client with ETag compare-and-swap.
 * Reads: households/{id}/members, notificationDevices, state, notebook, notificationDispatch (RTDB REST JSON)
 * Writes: households/{id}/notificationDispatch, expired notificationDevices removals (RTDB REST JSON) */

function buildUrl(databaseUrl, path) {
  const base = String(databaseUrl).trim().replace(/\/+$/, '');
  const clean = String(path)
    .split('/')
    .filter(Boolean)
    .map((segment) => encodeURIComponent(segment))
    .join('/');
  return `${base}/${clean}.json`;
}

export function createRtdbClient({ databaseUrl, getAccessToken, fetchImpl = fetch }) {
  async function request(path, { method = 'GET', headers = {}, body } = {}) {
    const token = await getAccessToken();
    return fetchImpl(buildUrl(databaseUrl, path), {
      method,
      headers: { Authorization: `Bearer ${token}`, ...headers },
      body,
    });
  }

  return {
    async get(path) {
      const response = await request(path);
      if (!response.ok) throw new Error(`RTDB GET failed (${response.status})`);
      return response.json();
    },

    async getWithEtag(path) {
      const response = await request(path, { headers: { 'X-Firebase-ETag': 'true' } });
      if (!response.ok) throw new Error(`RTDB GET failed (${response.status})`);
      return {
        value: await response.json(),
        etag: response.headers.get('etag') ?? 'null_etag',
      };
    },

    async putIfMatch(path, value, etag) {
      const response = await request(path, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', 'if-match': etag },
        body: JSON.stringify(value),
      });
      if (response.status === 412) return false;
      if (!response.ok) throw new Error(`RTDB PUT failed (${response.status})`);
      return true;
    },

    async remove(path) {
      const response = await request(path, { method: 'DELETE' });
      if (!response.ok) throw new Error(`RTDB DELETE failed (${response.status})`);
    },
  };
}
