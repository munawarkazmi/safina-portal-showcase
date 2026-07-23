import { ReactNode, useEffect, useState } from "react";
import { CREST_SVG } from "../lib/print";
import { photoUrl } from "../lib/photos";

export function Avatar({ path, name, size = 44 }: { path?: string | null; name?: string; size?: number }) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    setUrl(null);
    photoUrl(path).then((u) => { if (live) setUrl(u); });
    return () => { live = false; };
  }, [path]);
  const initials = (name || "").split(" ").filter(Boolean).slice(0, 2).map((w) => w[0]).join("").toUpperCase();
  return url
    ? <img className="avatar" src={url} alt={name || "photo"} style={{ width: size, height: size }} />
    : <span className="avatar avatar-blank" style={{ width: size, height: size, fontSize: size * 0.34 }}>{initials || "•"}</span>;
}

export function Crest({ width = 140 }: { width?: number }) {
  return (
    <div className="crest-wrap" style={{ width }}
      dangerouslySetInnerHTML={{ __html: CREST_SVG.replace('width="200"', 'width="100%"') }} />
  );
}

export function Card({ title, action, children }: { title?: string; action?: ReactNode; children: ReactNode }) {
  return (
    <section className="card">
      {(title || action) && (
        <header className="card-head">
          {title && <h2>{title}</h2>}
          {action && <div className="card-action">{action}</div>}
        </header>
      )}
      {children}
    </section>
  );
}

export function Spinner() {
  return <div className="spinner" role="status" aria-label="Loading" />;
}

export function Empty({ text }: { text: string }) {
  return <div className="empty">{text}</div>;
}

export function Badge({ tone = "gold", children }: { tone?: "gold" | "green" | "red" | "grey" | "navy"; children: ReactNode }) {
  return <span className={`badge badge-${tone}`}>{children}</span>;
}

export function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <header className="modal-head">
          <h2>{title}</h2>
          <button className="modal-x" onClick={onClose} aria-label="Close">×</button>
        </header>
        {children}
      </div>
    </div>
  );
}

export function statusTone(s: string): "gold" | "green" | "red" | "grey" {
  if (s === "present" || s === "approved" || s === "paid") return "green";
  if (s === "absent" || s === "denied") return "red";
  if (s === "late" || s === "partial") return "gold";
  return "grey";
}
