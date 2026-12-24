/** Empty in development and behind nginx, where the API has the same address as the page. */
export const API_URL = (import.meta.env.VITE_API_URL || '').replace(/\/$/, '');

export const SOCKET_URL = `${(import.meta.env.VITE_WS_URL || API_URL || window.location.origin).replace(/^http/, 'ws').replace(/\/$/, '')}/ws`;
