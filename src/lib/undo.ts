// 15-second undo for deletions. The delete does NOT happen until the
// timer runs out; pressing Undo cancels it entirely.
export interface PendingUndo {
  id: number;
  label: string;
  execute: () => Promise<void>;
  onUndone?: () => void;
  expiresAt: number;
}

let nextId = 1;
let pending: PendingUndo[] = [];
const listeners = new Set<() => void>();

export const UNDO_SECONDS = 15;

export function subscribeUndo(fn: () => void): () => void {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}
export function getPending(): PendingUndo[] { return pending; }
function notify() { listeners.forEach((f) => f()); }

export function scheduleUndo(label: string, execute: () => Promise<void>, onUndone?: () => void): void {
  const item: PendingUndo = {
    id: nextId++, label, execute, onUndone,
    expiresAt: Date.now() + UNDO_SECONDS * 1000,
  };
  pending = [...pending, item];
  notify();
  window.setTimeout(async () => {
    if (!pending.includes(item)) return; // was undone
    pending = pending.filter((p) => p !== item);
    notify();
    try { await item.execute(); } catch { /* row may already be gone */ }
  }, UNDO_SECONDS * 1000);
}

export function undo(id: number): void {
  const item = pending.find((p) => p.id === id);
  if (!item) return;
  pending = pending.filter((p) => p !== item);
  notify();
  item.onUndone?.();
}
