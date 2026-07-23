import { FormEvent, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { supabase } from "../lib/supabase";
import { useAuth } from "../auth/AuthContext";
import { SiteContent, fmtDate, todayISO } from "../lib/types";
import { Badge, Modal } from "./ui";

// ------------------------------------------------------------------
// Durood + Qur'an verse + Hadith cards (superadmin edits, all read)
// ------------------------------------------------------------------
export function ContentCards() {
  const { profile } = useAuth();
  const isSuper = profile?.role === "superadmin";
  const [rows, setRows] = useState<Record<string, SiteContent>>({});
  const [editing, setEditing] = useState<SiteContent | null>(null);

  async function load() {
    const { data } = await supabase.from("site_content").select("*");
    const m: Record<string, SiteContent> = {};
    ((data as SiteContent[]) ?? []).forEach((r) => { m[r.key] = r; });
    setRows(m);
  }
  useEffect(() => { load(); }, []);

  const durood = rows["durood"];
  const quran = rows["quran"];
  const hadith = rows["hadith"];
  if (!durood && !quran && !hadith) return null;

  const card = (c: SiteContent | undefined, title: string) => {
    if (!c || (!c.arabic && !c.translation)) return null;
    return (
      <div className="deen-card">
        <div className="deen-head">
          <span className="deen-title">{title}</span>
          {isSuper && <button className="btn-plain btn-sm" onClick={() => setEditing(c)}>Edit</button>}
        </div>
        {c.arabic && <div className="deen-arabic" dir="rtl" lang="ar">{c.arabic}</div>}
        {c.translation && <div className="deen-trans">{c.translation}</div>}
        {c.reference && <div className="deen-ref">{c.reference}</div>}
      </div>
    );
  };

  return (
    <>
      {durood && durood.arabic && (
        <div className="durood" dir="rtl" lang="ar">
          {durood.arabic}
          {isSuper && <button className="btn-plain btn-sm durood-edit" onClick={() => setEditing(durood)}>Edit</button>}
        </div>
      )}
      <div className="grid-2" style={{ marginBottom: 22 }}>
        {card(quran, "From the Qur'an")}
        {card(hadith, "From the Hadith")}
      </div>
      {editing && (
        <EditContentModal content={editing} onClose={() => setEditing(null)}
          onSaved={() => { setEditing(null); load(); }} />
      )}
    </>
  );
}

function EditContentModal({ content, onClose, onSaved }: {
  content: SiteContent; onClose: () => void; onSaved: () => void;
}) {
  const [arabic, setArabic] = useState(content.arabic);
  const [translation, setTranslation] = useState(content.translation);
  const [reference, setReference] = useState(content.reference);
  const [err, setErr] = useState("");
  const titles: Record<string, string> = { durood: "Durood Sharif", quran: "Qur'an verse", hadith: "Hadith" };

  async function save(e: FormEvent) {
    e.preventDefault(); setErr("");
    const { error } = await supabase.from("site_content")
      .update({ arabic, translation, reference, updated_at: new Date().toISOString() })
      .eq("key", content.key);
    if (error) { setErr(error.message); return; }
    onSaved();
  }

  return (
    <Modal title={`Edit: ${titles[content.key] ?? content.key}`} onClose={onClose}>
      <form onSubmit={save}>
        <label>Arabic (with tashkeel)</label>
        <textarea rows={3} dir="rtl" lang="ar" style={{ fontFamily: "Amiri, serif", fontSize: 20, lineHeight: 1.9 }}
          value={arabic} onChange={(e) => setArabic(e.target.value)} />
        {content.key !== "durood" && (
          <>
            <label>Translation</label>
            <textarea rows={2} value={translation} onChange={(e) => setTranslation(e.target.value)} />
            <label>Reference (e.g. Surah Ash-Sharh 94:6)</label>
            <input value={reference} onChange={(e) => setReference(e.target.value)} />
          </>
        )}
        {err && <div className="form-error">{err}</div>}
        <button className="btn-gold">Save</button>
      </form>
    </Modal>
  );
}

// ------------------------------------------------------------------
// Notices: anything ending or due within the next 5 days
// ------------------------------------------------------------------
export interface Notice { tone: "red" | "gold"; text: string; to: string; }

export function useNotices(): Notice[] | null {
  const { profile } = useAuth();
  const [notices, setNotices] = useState<Notice[] | null>(null);

  useEffect(() => {
    (async () => {
      if (!profile) return;
      const out: Notice[] = [];
      const today = todayISO();
      const soonD = new Date(); soonD.setDate(soonD.getDate() + 5);
      const soon = soonD.toISOString().slice(0, 10);

      if (profile.role === "student") {
        // fees are NOT included here: the dashboard's own fee banner
        // already shows the owed total, and doubling it looked broken
        const [subs, loans] = await Promise.all([
          supabase.from("facility_subscriptions").select("expires_on, recurring, facilities(name)")
            .eq("student_id", profile.id).is("ended_on", null).eq("recurring", false).not("expires_on", "is", null),
          supabase.from("book_loans").select("due_date, books(title)")
            .eq("student_id", profile.id).is("returned_at", null).not("due_date", "is", null),
        ]);
        ((subs.data as any[]) ?? []).forEach((s) => {
          if (s.expires_on <= soon) out.push({
            tone: s.expires_on < today ? "red" : "gold",
            text: `Your ${s.facilities?.name ?? "facility"} subscription ends ${fmtDate(s.expires_on)}. Renew it if you want to continue.`,
            to: "/facilities",
          });
        });
        ((loans.data as any[]) ?? []).forEach((l) => {
          if (l.due_date < today) out.push({
            tone: "red", text: `"${l.books?.title ?? "A book"}" was due back ${fmtDate(l.due_date)}. Please return it to the library.`, to: "/library",
          });
          else if (l.due_date <= soon) out.push({
            tone: "gold", text: `"${l.books?.title ?? "A book"}" is due back by ${fmtDate(l.due_date)}.`, to: "/library",
          });
        });
      }

      const { data: ev } = await supabase.from("events").select("title, event_date").eq("archived", false)
        .gte("event_date", today).lte("event_date", soon).order("event_date").limit(3);
      ((ev as any[]) ?? []).forEach((e) => {
        out.push({ tone: "gold", text: `${e.title} · ${fmtDate(e.event_date)}`, to: "/events" });
      });

      setNotices(out);
    })();
  }, [profile]);

  return notices;
}

export function NoticeList({ notices }: { notices: Notice[] | null }) {
  if (!notices || notices.length === 0) return null;
  return (
    <div style={{ marginBottom: 22 }}>
      {notices.map((n, i) => (
        <Link key={i} to={n.to} className="tt-slot notice-row"
          style={{ borderInlineStartColor: n.tone === "red" ? "#b23b3b" : "var(--gold)", textDecoration: "none", color: "inherit" }}>
          <Badge tone={n.tone}>{n.tone === "red" ? "action needed" : "coming up"}</Badge>
          <span className="tt-name">{n.text}</span>
        </Link>
      ))}
    </div>
  );
}

// ------------------------------------------------------------------
// Attendance donut (SVG, no libraries)
// ------------------------------------------------------------------
export function Donut({ pct, label }: { pct: number | null; label: string }) {
  const r = 42, c = 2 * Math.PI * r;
  const val = pct ?? 0;
  return (
    <div className="donut-wrap">
      <svg viewBox="0 0 110 110" width="110" height="110" role="img" aria-label={label}>
        <circle cx="55" cy="55" r={r} fill="none" stroke="rgba(200,162,76,.18)" strokeWidth="11" />
        <circle cx="55" cy="55" r={r} fill="none" stroke="var(--gold-b, #d8b74e)" strokeWidth="11"
          strokeLinecap="round" strokeDasharray={`${(val / 100) * c} ${c}`}
          transform="rotate(-90 55 55)" />
        <text x="55" y="60" textAnchor="middle" fontSize="22" fontWeight="700"
          fontFamily="Cormorant Garamond, serif" fill="var(--gold-b, #d8b74e)">
          {pct === null ? "–" : `${pct}%`}
        </text>
      </svg>
      <div className="donut-label">{label}</div>
    </div>
  );
}
