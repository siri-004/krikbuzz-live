import { useCallback, useState } from 'react';
import { api } from '../lib/api';
import { AuthResponse, PublicUser } from '../types';

const AUTH_STORAGE_KEY = 'krikbuzz_auth';

interface StoredAuth {
  token: string;
  user: PublicUser;
}

function loadStoredAuth(): StoredAuth | null {
  try {
    const raw = localStorage.getItem(AUTH_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredAuth>;
    if (
      parsed &&
      typeof parsed.token === 'string' &&
      parsed.token.length > 0 &&
      parsed.user &&
      typeof parsed.user.id === 'string' &&
      typeof parsed.user.email === 'string' &&
      typeof parsed.user.name === 'string' &&
      (parsed.user.role === 'fan' || parsed.user.role === 'admin')
    ) {
      return { token: parsed.token, user: parsed.user };
    }
  } catch {
    // Ignore invalid storage entries.
  }
  return null;
}

function saveAuth(auth: AuthResponse | null): void {
  try {
    if (!auth) {
      localStorage.removeItem(AUTH_STORAGE_KEY);
    } else {
      localStorage.setItem(
        AUTH_STORAGE_KEY,
        JSON.stringify({ token: auth.token, user: auth.user })
      );
    }
  } catch {
    // Ignore storage errors.
  }
}

export function useAuth() {
  const [auth, setAuth] = useState<StoredAuth | null>(() => loadStoredAuth());

  const applyAuth = useCallback((next: AuthResponse) => {
    saveAuth(next);
    setAuth({ token: next.token, user: next.user });
  }, []);

  const login = useCallback(
    async (email: string, password: string) => {
      const res = await api.login({ email, password });
      applyAuth(res);
      return res.user;
    },
    [applyAuth]
  );

  const signup = useCallback(
    async (name: string, email: string, password: string) => {
      const res = await api.signup({ name, email, password });
      applyAuth(res);
      return res.user;
    },
    [applyAuth]
  );

  const logout = useCallback(() => {
    saveAuth(null);
    setAuth(null);
  }, []);

  return {
    token: auth?.token ?? null,
    user: auth?.user ?? null,
    isAuthenticated: Boolean(auth),
    login,
    signup,
    logout,
  };
}
