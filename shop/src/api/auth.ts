import { api } from './client';
import type { User } from '@/types';

export interface AuthSession {
  user: User;
  accessToken: string;
}

export const authApi = {
  /** Exchanges a Google ID token for a HUMOVARE session. */
  google: (credential: string) =>
    api.post<AuthSession & { created: boolean }>('/auth/google', { credential }),

  /** Sign-in providers the shop has configured; the Google client ID is public. */
  providers: () => api.get<{ google: { clientId: string } | null }>('/auth/providers'),

  logout: () => api.post<null>('/auth/logout'),

  me: () => api.get<{ user: User }>('/auth/me'),
};
