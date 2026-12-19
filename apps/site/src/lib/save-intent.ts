// A URL may name a listing, but only a local Save gesture starts a pending save.
// Keep the cycle ID separate from the slug: annual programme pages can change cycles.
export type SaveIntent = { path: string; cycle: string; expires: number };
export const lifetime = 15 * 60_000;
const guestKey = 'gb.save-click';
const readyKey = 'gb.save-ready';

export function rememberSave(cycle: string) {
  try {
    const path = location.pathname.replace(/\/$/, '');
    sessionStorage.setItem(guestKey, JSON.stringify({ path, cycle, expires: Date.now() + lifetime }));
  } catch { /* Without storage the member can tap Save again after signing in. */ }
}

export function pendingSave(next: string, cycle: string | null): SaveIntent | null {
  try {
    const item = JSON.parse(sessionStorage.getItem(guestKey) ?? 'null');
    if (cycle && item?.cycle === cycle && item.path === next && item.expires > Date.now()) return item;
    sessionStorage.removeItem(guestKey);
  } catch { /* storage unavailable */ }
  return null;
}

export function readySave(item: SaveIntent | null, userId: string) {
  try {
    sessionStorage.removeItem(guestKey);
    sessionStorage.removeItem(readyKey);
    if (item && item.expires > Date.now()) {
      sessionStorage.setItem(readyKey, JSON.stringify({ ...item, userId }));
    }
  } catch { /* storage unavailable */ }
}

// Consume synchronously, before the first request. A failed write requires a deliberate retry.
export function takeSave(cycle: string | undefined): string | null {
  try {
    const item = JSON.parse(sessionStorage.getItem(readyKey) ?? 'null');
    sessionStorage.removeItem(readyKey);
    if (cycle && item?.cycle === cycle && item.path === location.pathname.replace(/\/$/, '') &&
        item.expires > Date.now() && typeof item.userId === 'string') return item.userId;
  } catch { /* storage unavailable */ }
  return null;
}
