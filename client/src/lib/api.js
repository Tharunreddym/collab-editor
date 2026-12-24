import { API_URL } from './urls';

const BASE = `${API_URL}/api`;

function getToken() {
  return localStorage.getItem('token');
}

async function request(path, options = {}) {
  const token = getToken();
  const res = await fetch(`${BASE}${path}`, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...options.headers,
    },
    body: options.body ? JSON.stringify(options.body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error || 'The server did not answer. Try again.'), { status: res.status });
  return data;
}

export const api = {
  auth: {
    register: (body) => request('/auth/register', { method: 'POST', body }),
    login:    (body) => request('/auth/login',    { method: 'POST', body }),
    me:       ()     => request('/auth/me'),
  },
  rooms: {
    list:   ()      => request('/rooms'),
    get:    (id)    => request(`/rooms/${id}`),
    create: (body)  => request('/rooms', { method: 'POST', body }),
    history: (id)   => request(`/rooms/${id}/history`),
    invite: (id, body) => request(`/rooms/${id}/invite`, { method: 'POST', body }),
  },
};
