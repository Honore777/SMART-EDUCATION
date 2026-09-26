import { create } from 'zustand';
import { persist } from 'zustand/middleware';

interface AuthUser {
  sub: string;
  role: string;
  tenant_id: number;
  /** True while the account still uses a temporary password. */
  must_change_password?: boolean;
}

interface AuthState {
  user: AuthUser | null;
  setUser: (user: AuthUser) => void;
  logout: () => void;
}

// No token is kept here; the FastAPI JWT is stored in an HttpOnly cookie.
// Only non-sensitive user claims live in this store and are persisted locally.
export const useAuthStore = create<AuthState>()(
  persist(
    (set) => ({
      user: null,
      setUser: (user) => set({ user }),
      logout: () => set({ user: null }),
    }),
    {
      name: 'auth-user',
      partialize: (state) => ({ user: state.user }),
    }
  )
);
