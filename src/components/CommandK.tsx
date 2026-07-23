import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { supabase } from "../lib/supabase";
import { useAuth } from "../auth/AuthContext";
import { fmtDate, fmtRoll } from "../lib/types";
import { Badge, Modal, Spinner } from "./ui";
import { openReport, esc } from "../lib/print";

interface Hit { group: string; title: string; sub?: string; to?: string }

// Go-to shortcuts: press g, then the letter. Only routes the current
// role actually has are active (and listed in the help screen).
const GO: [string, string, string][] = [
  ["d", "/", "Dashboard"], ["t", "/timetable", "Timetable"], ["h", "/homework", "Homework"],
  ["a", "/attendance", "Attendance"], ["m", "/grades", "Grades (marks)"], ["f", "/facilities", "Facilities"],
  ["l", "/library", "Library"], ["s", "/fees", "Fees"], ["e", "/events", "Events"],
  ["p", "/people", "People"], ["o", "/courses", "Courses & batches"], ["c", "/classes", "Classes"],
  ["b", "/billing", "Billing"], ["y", "/payroll", "Payroll"], ["r", "/reports", "Reports"],
  ["u", "/audit", "Audit log"], ["i", "/me", "My ID & details"],
];

const ROUTES_BY_ROLE: Record<string, string[]> = {
  student: ["/", "/timetable", "/homework", "/attendance", "/grades", "/facilities", "/library", "/fees", "/events", "/me"],
  teacher: ["/", "/classes", "/timetable", "/events", "/me"],
  admin: ["/", "/people", "/courses", "/classes", "/facilities", "/library", "/events", "/me"],
  superadmin: ["/", "/people", "/courses", "/classes", "/facilities", "/library", "/billing", "/payroll", "/reports", "/audit", "/events", "/me"],
  accounts: ["/", "/payroll", "/events", "/me"],
  librarian: ["/", "/events", "/me"],
  facility_staff: ["/", "/events", "/me"],
};

export default function CommandK() {
  const { profile } = useAuth();
  const navigate = useNavigate();
  const [searchOpen, setSearchOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const goPending = useRef(false);
  const goTimer = useRef<number | null>(null);
  const role = profile?.role ?? "student";
  const myRoutes = ROUTES_BY_ROLE[role] ?? ["/"];
  const goList = GO.filter(([, to]) => myRoutes.includes(to));

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      const el = e.target as HTMLElement;
      const typing = el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.tagName === "SELECT" || el.isContentEditable;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setHelpOpen(false); setSearchOpen(true);
        return;
      }
      if (typing) return;
      if (e.key === "?") { e.preventDefault(); setSearchOpen(false); setHelpOpen(true); return; }
      if (e.key === "g" && !e.ctrlKey && !e.metaKey && !e.altKey) {
        goPending.current = true;
        if (goTimer.current) window.clearTimeout(goTimer.current);
        goTimer.current = window.setTimeout(() => { goPending.current = false; }, 1200);
        return;
      }
      if (goPending.current) {
        const hit = goList.find(([k]) => k === e.key.toLowerCase());
        goPending.current = false;
        if (hit) { e.preventDefault(); navigate(hit[1]); }
      }
    }
    function onOpen() { setSearchOpen(true); }
    window.addEventListener("keydown", onKey);
    window.addEventListener("open-search", onOpen);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("open-search", onOpen);
    };
  }, [role, navigate]);

  return (
    <>
      {searchOpen && <SearchModal role={role} onClose={() => setSearchOpen(false)}
        onGo={(to) => { setSearchOpen(false); navigate(to); }} />}
      {helpOpen && <HelpModal role={role} goList={goList} onClose={() => setHelpOpen(false)} />}
    </>
  );
}

function SearchModal({ role, onClose, onGo }: {
  role: string; onClose: () => void; onGo: (to: string) => void;
}) {
  const { profile } = useAuth();
  const [q, setQ] = useState("");
  const [hits, setHits] = useState<Hit[] | null>([]);
  const inputRef = useRef<HTMLInputElement>(null);
  const timer = useRef<number | null>(null);

  useEffect(() => { inputRef.current?.focus(); }, []);

  useEffect(() => {
    if (timer.current) window.clearTimeout(timer.current);
    if (!q.trim()) { setHits([]); return; }
    setHits(null);
    timer.current = window.setTimeout(run, 260);
    return () => { if (timer.current) window.clearTimeout(timer.current); };
  }, [q]);

  async function run() {
    const term = q.trim();
    const like = `%${term}%`;
    const out: Hit[] = [];
    const jobs: Promise<void>[] = [];
    const isAdmin = role === "admin" || role === "superadmin";
    const isStaffish = isAdmin || role === "teacher";

    if (isAdmin) {
      jobs.push(supabase.from("profiles")
        .select("id, full_name, email, role, roll_no, roll_year")
        .or(`full_name.ilike.${like},email.ilike.${like}`)
        .limit(6).then(({ data }) => {
          ((data as any[]) ?? []).forEach((p) => out.push({
            group: "People", title: p.full_name || p.email,
            sub: `${p.role}${p.roll_no != null ? ` · ${fmtRoll(p.roll_no, p.roll_year)}` : ""}`,
            to: `/people/${p.id}`,
          }));
        }) as any);
      // roll number search, e.g. "SI-260001" or "260001"
      const m = term.replace(/^si-?/i, "").match(/^(\d{2})(\d{1,4})$/);
      if (m) {
        jobs.push(supabase.from("profiles").select("id, full_name, roll_no, roll_year")
          .eq("roll_year", 2000 + Number(m[1])).eq("roll_no", Number(m[2])).limit(2)
          .then(({ data }) => {
            ((data as any[]) ?? []).forEach((p) => out.push({
              group: "People", title: p.full_name, sub: fmtRoll(p.roll_no, p.roll_year), to: `/people/${p.id}`,
            }));
          }) as any);
      }
    }
    if (isStaffish) {
      let cq = supabase.from("classes").select("id, name, teacher_id").ilike("name", like).limit(5);
      if (role === "teacher") cq = cq.eq("teacher_id", profile!.id);
      jobs.push(cq.then(({ data }) => {
        ((data as any[]) ?? []).forEach((c) => out.push({ group: "Classes", title: c.name, to: `/classes/${c.id}` }));
      }) as any);
    }
    if (["student", "admin", "superadmin", "librarian"].includes(role)) {
      jobs.push(supabase.from("books").select("id, title, author")
        .or(`title.ilike.${like},author.ilike.${like}`).limit(5)
        .then(({ data }) => {
          ((data as any[]) ?? []).forEach((b) => out.push({
            group: "Library", title: b.title, sub: b.author,
            to: role === "librarian" ? "/" : "/library",
          }));
        }) as any);
    }
    if (role === "student") {
      jobs.push(supabase.from("homework").select("id, title, due_date").ilike("title", like).eq("archived", false)
        .order("created_at", { ascending: false }).limit(5)
        .then(({ data }) => {
          ((data as any[]) ?? []).forEach((h) => out.push({
            group: "Homework", title: h.title, sub: h.due_date ? `due ${fmtDate(h.due_date)}` : undefined, to: "/homework",
          }));
        }) as any);
    }
    if (["student", "admin", "superadmin"].includes(role)) {
      jobs.push(supabase.from("facilities").select("id, name").ilike("name", like).eq("active", true).limit(4)
        .then(({ data }) => {
          ((data as any[]) ?? []).forEach((f) => out.push({ group: "Facilities", title: f.name, to: "/facilities" }));
        }) as any);
    }
    jobs.push(supabase.from("events").select("id, title, event_date").ilike("title", like).eq("archived", false)
      .order("event_date", { ascending: false }).limit(5)
      .then(({ data }) => {
        ((data as any[]) ?? []).forEach((e) => out.push({
          group: "Events", title: e.title, sub: fmtDate(e.event_date), to: "/events",
        }));
      }) as any);

    await Promise.all(jobs);
    setHits(out);
  }

  const groups = [...new Set((hits ?? []).map((h) => h.group))];

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal cmdk" onClick={(e) => e.stopPropagation()}>
        <input ref={inputRef} className="cmdk-input" placeholder="Search students, classes, books, events…"
          value={q} onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Escape") onClose(); }} />
        {hits === null && <Spinner />}
        {hits !== null && q.trim() !== "" && hits.length === 0 && (
          <p style={{ fontSize: 14, color: "var(--muted)", padding: "14px 4px" }}>Nothing found for "{q.trim()}".</p>
        )}
        {hits !== null && groups.map((g) => (
          <div key={g}>
            <div className="cmdk-group">{g}</div>
            {hits.filter((h) => h.group === g).map((h, i) => (
              <button key={i} className="cmdk-hit" onClick={() => h.to && onGo(h.to)}>
                <b>{h.title}</b>{h.sub && <span className="cmdk-sub">{h.sub}</span>}
              </button>
            ))}
          </div>
        ))}
        <div className="cmdk-foot">Press <b>Esc</b> to close · <b>?</b> anywhere shows all shortcuts</div>
      </div>
    </div>
  );
}

function HelpModal({ role, goList, onClose }: {
  role: string; goList: [string, string, string][]; onClose: () => void;
}) {
  function printSheet() {
    const rows = [
      `<tr><td><b>Ctrl + K</b> (Cmd + K on Mac)</td><td>Search everything</td></tr>`,
      `<tr><td><b>?</b></td><td>Show this shortcuts list</td></tr>`,
      `<tr><td><b>Esc</b></td><td>Close any window</td></tr>`,
      ...goList.map(([k, , label]) => `<tr><td><b>g</b> then <b>${esc(k)}</b></td><td>Go to ${esc(label)}</td></tr>`),
    ].join("");
    openReport("Keyboard shortcuts", `Safina Portal · ${role} account`,
      `<table><thead><tr><th>Keys</th><th>What it does</th></tr></thead><tbody>${rows}</tbody></table>
       <p class="note">Shortcuts work anywhere in the portal, except while typing in a box.</p>`,
      false);
  }

  return (
    <Modal title="Keyboard shortcuts" onClose={onClose}>
      <table className="tbl">
        <tbody>
          <tr><td><Badge tone="navy">Ctrl + K</Badge></td><td>Search everything</td></tr>
          <tr><td><Badge tone="navy">?</Badge></td><td>Show this list</td></tr>
          <tr><td><Badge tone="navy">Esc</Badge></td><td>Close any window</td></tr>
          {goList.map(([k, , label]) => (
            <tr key={k}><td><Badge tone="gold">g then {k}</Badge></td><td>Go to {label}</td></tr>
          ))}
        </tbody>
      </table>
      <button className="btn-plain btn-sm" style={{ marginTop: 14 }} onClick={printSheet}>Print cheat sheet</button>
    </Modal>
  );
}
