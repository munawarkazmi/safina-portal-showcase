import { useEffect, useState } from "react";
import { getPending, subscribeUndo, undo, PendingUndo } from "../lib/undo";

export function UndoToasts() {
  const [items, setItems] = useState<PendingUndo[]>(getPending());
  const [, setTick] = useState(0);

  useEffect(() => subscribeUndo(() => setItems([...getPending()])), []);
  useEffect(() => {
    if (items.length === 0) return;
    const t = window.setInterval(() => setTick((n) => n + 1), 1000);
    return () => window.clearInterval(t);
  }, [items.length]);

  if (items.length === 0) return null;
  return (
    <div className="undo-stack">
      {items.map((it) => {
        const secs = Math.max(0, Math.ceil((it.expiresAt - Date.now()) / 1000));
        return (
          <div className="undo-toast" key={it.id}>
            <span>{it.label}</span>
            <button className="undo-btn" onClick={() => undo(it.id)}>Undo ({secs})</button>
          </div>
        );
      })}
    </div>
  );
}
