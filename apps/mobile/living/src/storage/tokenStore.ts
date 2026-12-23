// Secure session persistence. Tokens live ONLY in the platform secure store (iOS Keychain / Android Keystore via expo-secure-store); never in AsyncStorage, never in a log, never in the URL.
// The store is injected, so the rules (shape validation, expiry, corrupt data, clearing) are tested without a device. The web preview has no secure store and keeps tokens in memory only.
export interface StoredSession { accessToken: string; refreshToken: string; /** Unix seconds when the access token expires (from the auth response; the server still decides). */ expiresAt: number }
export interface SecureBackend { getItem(key: string): Promise<string | null>; setItem(key: string, value: string): Promise<void>; deleteItem(key: string): Promise<void> }
const KEY = 'nivenxa.living.session.v1'
const isSession = (v: unknown): v is StoredSession => {
  const s = v as StoredSession
  return !!s && typeof s.accessToken === 'string' && s.accessToken.length > 0 && typeof s.refreshToken === 'string' && s.refreshToken.length > 0 && typeof s.expiresAt === 'number' && Number.isFinite(s.expiresAt)
}
export function createTokenStore(backend: SecureBackend, now: () => number = () => Math.floor(Date.now() / 1000)) {
  return {
    async save(session: StoredSession): Promise<void> { if (!isSession(session)) throw new Error('invalid session'); await backend.setItem(KEY, JSON.stringify(session)) },
    /** The stored session, or null if there is none, it is unreadable, or it has the wrong shape (a corrupt entry is deleted, never trusted). */
    async load(): Promise<StoredSession | null> {
      let raw: string | null
      try { raw = await backend.getItem(KEY) } catch { return null }
      if (!raw) return null
      try { const v = JSON.parse(raw); if (isSession(v)) return v } catch { /* fall through */ }
      await backend.deleteItem(KEY).catch(() => undefined); return null
    },
    /** Access token if still valid with a 30 s safety margin; null means "refresh it (or sign in again)". */
    async accessToken(): Promise<string | null> { const s = await this.load(); return s && s.expiresAt - 30 > now() ? s.accessToken : null },
    async clear(): Promise<void> { await backend.deleteItem(KEY).catch(() => undefined) },
  }
}
export type TokenStore = ReturnType<typeof createTokenStore>
