import { createContext, useContext, useState, useEffect } from 'react';
import { api } from './api';

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [user, setUser]   = useState(null);
  const [token, setToken] = useState(() => localStorage.getItem('token'));
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!token) { setLoading(false); return undefined; }
    let retry;
    const load = () =>
      api.auth.me()
        .then(({ user }) => { setUser(user); setLoading(false); })
        .catch((err) => {
          // Only a refused token signs you out. A server that is restarting does not.
          if (err.status === 401 || err.status === 404) {
            localStorage.removeItem('token');
            setToken(null);
            setLoading(false);
          } else retry = setTimeout(load, 2000);
        });
    load();
    return () => clearTimeout(retry);
  }, [token]);

  function login(token, user) {
    localStorage.setItem('token', token);
    setToken(token);
    setUser(user);
  }

  function logout() {
    localStorage.removeItem('token');
    setToken(null);
    setUser(null);
  }

  return (
    <AuthContext.Provider value={{ user, token, loading, login, logout }}>
      {children}
    </AuthContext.Provider>
  );
}

export const useAuth = () => useContext(AuthContext);
