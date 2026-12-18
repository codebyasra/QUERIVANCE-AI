const PREFIX = 'qv:'
export const storage = {
  get<T>(key: string, fallback: T): T { try { const v = localStorage.getItem(PREFIX + key); return v ? (JSON.parse(v) as T) : fallback } catch { return fallback } },
  set<T>(key: string, value: T) { try { localStorage.setItem(PREFIX + key, JSON.stringify(value)) } catch { /* quota or private mode */ } },
  remove(key: string) { try { localStorage.removeItem(PREFIX + key) } catch { /* ignore */ } },
}
