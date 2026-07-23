import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { supabase } from "../../lib/supabase";
import { useAuth } from "../../auth/AuthContext";
import { Homework, Slot, EventRow, fmtDate, fmtTime, todayISO, WEEKDAYS } from "../../lib/types";
import { Card, Spinner, Empty, Badge } from "../../components/ui";
import { ContentCards, NoticeList, Donut, useNotices } from "../../components/DashboardExtras";

export default function StudentDashboard() {
  const { profile } = useAuth();
  const [slots, setSlots] = useState<Slot[]>([]);
  const [hw, setHw] = useState<Homework[]>([]);
  const [events, setEvents] = useState<EventRow[]>([]);
  const [owed, setOwed] = useState<{ amount: number; due: string | null; overdue: boolean }>({ amount: 0, due: null, overdue: false });
  const [attPct, setAttPct] = useState<number | null>(null);
  const [booksOut, setBooksOut] = useState(0);
  const [loading, setLoading] = useState(true);
  const notices = useNotices();

  // JS getDay(): 0=Sunday; our weekday: 0=Monday
  const todayIdx = (new Date().getDay() + 6) % 7;

  useEffect(() => {
    (async () => {
      if (!profile) return;
      const { data: enr } = await supabase.from("enrollments").select("class_id").eq("student_id", profile.id);
      const ids = (enr ?? []).map((r: any) => r.class_id);
      if (ids.length > 0) {
        const [s, h] = await Promise.all([
          supabase.from("timetable_slots").select("*, classes(name)").in("class_id", ids).eq("weekday", todayIdx).order("start_time"),
          supabase.from("homework").select("*, classes(name)").in("class_id", ids).eq("archived", false).gte("due_date", todayISO()).order("due_date").limit(5),
        ]);
        setSlots((s.data as Slot[]) ?? []);
        setHw((h.data as Homework[]) ?? []);
      }
      const [ev, inv, pay, att, loans] = await Promise.all([
        supabase.from("events").select("*").eq("archived", false).gte("event_date", todayISO()).order("event_date").limit(4),
        supabase.from("invoices").select("id, amount, due_date, status").eq("student_id", profile.id).in("status", ["unpaid", "partial"]),
        supabase.from("payments").select("invoice_id, amount"),
        supabase.from("attendance").select("status").eq("student_id", profile.id).order("on_date", { ascending: false }).limit(60),
        supabase.from("book_loans").select("id", { count: "exact", head: true }).eq("student_id", profile.id).is("returned_at", null),
      ]);
      setEvents((ev.data as EventRow[]) ?? []);

      const paidBy: Record<string, number> = {};
      ((pay.data as any[]) ?? []).forEach((p) => { paidBy[p.invoice_id] = (paidBy[p.invoice_id] ?? 0) + Number(p.amount); });
      const openInv = ((inv.data as any[]) ?? []);
      const total = openInv.reduce((a, i) => a + Math.max(0, Number(i.amount) - (paidBy[i.id] ?? 0)), 0);
      const dues = openInv.map((i) => i.due_date).filter(Boolean).sort();
      setOwed({ amount: total, due: dues[0] ?? null, overdue: dues.length > 0 && dues[0] < todayISO() });

      const rows = (att.data as any[]) ?? [];
      if (rows.length > 0) {
        const ok = rows.filter((r) => r.status === "present" || r.status === "late").length;
        setAttPct(Math.round((ok / rows.length) * 100));
      }
      setBooksOut(loans.count ?? 0);
      setLoading(false);
    })();
  }, [profile]);

  if (loading) return <Spinner />;

  return (
    <div>
      <h1 className="page-title">Assalamu alaikum, {profile?.full_name.split(" ")[0] || "student"}</h1>
      <p className="page-sub">Here is your day at a glance.</p>

      <ContentCards />

      {owed.amount > 0 && (
        <div className="tt-slot" style={{ marginBottom: 20, borderInlineStartColor: "#b23b3b" }}>
          <span className="tt-name">
            {owed.overdue
              ? <>A fee of <b>Rs {owed.amount.toLocaleString()}</b> is <b style={{ color: "#a33c3c" }}>overdue</b>. Please pay at the office.</>
              : <>Fees of <b>Rs {owed.amount.toLocaleString()}</b> are payable at the office{owed.due ? <> by <b>{fmtDate(owed.due)}</b></> : ""}.</>}
          </span>
          <Link className="btn-navy btn-sm" to="/fees">View breakdown</Link>
        </div>
      )}

      <NoticeList notices={notices} />

      <div className="grid-3">
        <div className="stat stat-donut"><Donut pct={attPct} label="Attendance (last 60)" /></div>
        <div className="stat"><div className="n">{hw.length}</div><div className="l">Homework due</div></div>
        <div className="stat"><div className="n">{booksOut}</div><div className="l">Library books with you</div></div>
      </div>

      <div className="grid-2">
        <Card title={`Today's classes · ${WEEKDAYS[todayIdx]}`}>
          {slots.length === 0 && <Empty text="No classes scheduled today." />}
          {slots.map((s) => (
            <div className="tt-slot" key={s.id}>
              <span className="tt-time">{fmtTime(s.start_time)} – {fmtTime(s.end_time)}</span>
              <span className="tt-name">{(s as any).classes?.name}</span>
              {s.room && <span className="tt-room">{s.room}</span>}
            </div>
          ))}
        </Card>
        <Card title="Homework due" action={<Link to="/homework" className="btn-plain btn-sm">View all</Link>}>
          {hw.length === 0 && <Empty text="Nothing due. Well done." />}
          {hw.map((h) => (
            <div className="tt-slot" key={h.id}>
              <span className="tt-name"><b>{h.title}</b> · {(h as any).classes?.name}</span>
              <Badge tone="gold">due {fmtDate(h.due_date)}</Badge>
            </div>
          ))}
        </Card>
      </div>
      <Card title="Upcoming events" action={<Link to="/events" className="btn-plain btn-sm">All events</Link>}>
        {events.length === 0 && <Empty text="No upcoming events." />}
        {events.map((e) => (
          <div className="tt-slot" key={e.id}>
            <span className="tt-time">{fmtDate(e.event_date)}</span>
            <span className="tt-name"><b>{e.title}</b>{e.details ? ` · ${e.details}` : ""}</span>
          </div>
        ))}
      </Card>
    </div>
  );
}
