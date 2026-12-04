import { get } from './store.js';

export async function api(path, { method = 'GET', body, form } = {}) {
  const headers = {};
  const token = get().me?.token || localStorage.getItem('bt.token');
  if (token) headers.authorization = 'Bearer ' + token;
  if (body && !form) headers['content-type'] = 'application/json';
  const r = await fetch(path, { method, headers, body: form || (body ? JSON.stringify(body) : undefined) });
  const text = await r.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = { error: text.slice(0, 200) }; }
  if (!r.ok) { const e = new Error(data?.error || `요청 실패 (${r.status})`); e.status = r.status; e.action = data?.action; e.code = data?.code; throw e; }
  return data;
}
export const post = (path, body) => api(path, { method: 'POST', body });

export function subscribe(onEvent) {
  let es, closed = false;
  const open = () => {
    es = new EventSource('/api/events');
    es.onmessage = (m) => { try { onEvent(JSON.parse(m.data)); } catch { /* ignore */ } };
    es.onerror = () => { es.close(); if (!closed) setTimeout(open, 2500); };
  };
  open();
  return () => { closed = true; es?.close(); };
}
