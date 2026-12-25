/**
 * REST API client for Cross-Stitch Studio backend.
 */

async function request(url, options = {}) {
  const res = await fetch(url, {
    headers: {
      'Content-Type': 'application/json',
      ...(options.headers || {}),
    },
    ...options,
  });
  let data = null;
  try {
    data = await res.json();
  } catch {
    data = null;
  }
  if (!res.ok) {
    throw new Error((data && data.error) || `Request failed (${res.status})`);
  }
  return data;
}

export const api = {
  getInfo() {
    return request('/api/info');
  },
  getUpdateStatus() {
    return request('/api/update/status');
  },
  checkForUpdates() {
    return request('/api/update/check', { method: 'POST', body: '{}' });
  },
  setAutoUpdateCheck(enabled) {
    return request('/api/update/settings', {
      method: 'POST',
      body: JSON.stringify({ auto_check_enabled: Boolean(enabled) }),
    });
  },
  applyUpdate() {
    return request('/api/update/apply', { method: 'POST', body: '{}' });
  },
  searchThreads(query = '', limit = 80) {
    const params = new URLSearchParams({ q: query, limit: String(limit) });
    return request(`/api/threads?${params.toString()}`);
  },
  matchThreads(hex, limit = 6) {
    const params = new URLSearchParams({ hex, limit: String(limit) });
    return request(`/api/threads/match?${params.toString()}`);
  },
  convertImage(payload) {
    return request('/api/convert', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },
  autoBackstitch(payload) {
    return request('/api/backstitch/auto', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },
  listPatterns() {
    return request('/api/patterns');
  },
  getPattern(id) {
    return request(`/api/patterns/${encodeURIComponent(id)}`);
  },
  createPattern(payload) {
    return request('/api/patterns', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },
  updatePattern(id, patch) {
    return request(`/api/patterns/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    });
  },
  duplicatePattern(id, resetProgress = false) {
    return request(`/api/patterns/${encodeURIComponent(id)}/duplicate`, {
      method: 'POST',
      body: JSON.stringify({ reset_progress: resetProgress }),
    });
  },
  deletePattern(id) {
    return request(`/api/patterns/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
  },
};
