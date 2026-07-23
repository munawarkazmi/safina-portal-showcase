import { FormEvent, useEffect, useState } from "react";
import { supabase } from "../../lib/supabase";
import { useAuth } from "../../auth/AuthContext";
import { EventRow, fmtDate, todayISO } from "../../lib/types";
import { Card, Spinner, Empty, Modal, Badge } from "../../components/ui";
import { scheduleUndo } from "../../lib/undo";

export default function Events() {
  const { profile } = useAuth();
  const isAdmin = profile?.role === "admin" || profile?.role === "superadmin";
  const [events, setEvents] = useState<EventRow[] | null>(null);
  const [adding, setAdding] = useState(false);
  const [showArchived, setShowArchived] = useState(false);
  const [editing, setEditing] = useState<EventRow | null>(null);
  const [title, setTitle] = useState("");
  const [details, setDetails] = useState("");
  const [date, setDate] = useState(todayISO());
  const [err, setErr] = useState("");

  async function load() {
    const { data } = await supabase.from("events").select("*").order("event_date", { ascending: true });
    setEvents((data as EventRow[]) ?? []);
  }
  useEffect(() => { load(); }, []);

  function openEdit(ev: EventRow) {
    setEditing(ev); setTitle(ev.title); setDetails(ev.details); setDate(ev.event_date); setErr("");
  }

  async function saveEvent(e: FormEvent) {
    e.preventDefault();
    setErr("");
    const row = { title, details, event_date: date };
    const { error } = editing
      ? await supabase.from("events").update(row).eq("id", editing.id)
      : await supabase.from("events").insert({ ...row, created_by: profile!.id });
    if (error) { setErr(error.message); return; }
    setAdding(false); setEditing(null); setTitle(""); setDetails(""); setDate(todayISO());
    load();
  }

  // Events are never truly deleted: archiving hides them, and the
  // archive can always be reopened and restored.
  function remove(ev: EventRow) {
    setEvents((events ?? []).map((e) => e.id === ev.id ? { ...e, archived: true } : e));
    scheduleUndo(`Archived "${ev.title}"`,
      async () => { await supabase.from("events").update({ archived: true }).eq("id", ev.id); },
      load);
  }

  function clearPast() {
    const cutoff = todayISO();
    const past = (events ?? []).filter((e) => e.event_date < cutoff && !e.archived);
    if (past.length === 0) return;
    setEvents((events ?? []).map((e) => e.event_date < cutoff ? { ...e, archived: true } : e));
    scheduleUndo(`Archived ${past.length} past event${past.length === 1 ? "" : "s"}`,
      async () => { await supabase.from("events").update({ archived: true }).lt("event_date", cutoff).eq("archived", false); },
      load);
  }

  async function restore(ev: EventRow) {
    await supabase.from("events").update({ archived: false }).eq("id", ev.id);
    load();
  }

  if (!events) return <Spinner />;
  const today = todayISO();
  const live = events.filter((e) => !e.archived);
  const upcoming = live.filter((e) => e.event_date >= today);
  const past = live.filter((e) => e.event_date < today).reverse();
  const archived = events.filter((e) => e.archived).reverse();

  return (
    <div>
      <h1 className="page-title">Events</h1>
      <p className="page-sub">Announcements and upcoming dates at the institute.</p>
      <Card title="Upcoming" action={isAdmin && <button className="btn-navy btn-sm" onClick={() => setAdding(true)}>Add event</button>}>
        {upcoming.length === 0 && <Empty text="No upcoming events." />}
        <div className="tbl-scroll">
          {upcoming.length > 0 && (
            <table className="tbl">
              <thead><tr><th>Date</th><th>Event</th><th>Details</th>{isAdmin && <th />}</tr></thead>
              <tbody>
                {upcoming.map((e) => (
                  <tr key={e.id}>
                    <td><Badge tone="gold">{fmtDate(e.event_date)}</Badge></td>
                    <td><b>{e.title}</b></td>
                    <td>{e.details}</td>
                    {isAdmin && <td>
                      <div className="row-actions">
                        <button className="btn-plain btn-sm" onClick={() => openEdit(e)}>Edit</button>
                        <button className="btn-danger btn-sm" onClick={() => remove(e)}>Archive</button>
                      </div>
                    </td>}
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </Card>
      {past.length > 0 && (
        <Card title="Past events" action={isAdmin && (
          <button className="btn-danger btn-sm" onClick={clearPast}>Archive all past events</button>
        )}>
          <div className="tbl-scroll">
            <table className="tbl">
              <tbody>
                {past.map((e) => (
                  <tr key={e.id}>
                    <td>{fmtDate(e.event_date)}</td>
                    <td><b>{e.title}</b></td>
                    <td>{e.details}</td>
                    {isAdmin && <td style={{ textAlign: "right" }}>
                      <button className="btn-danger btn-sm" onClick={() => remove(e)}>Archive</button>
                    </td>}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {isAdmin && archived.length > 0 && (
        <Card title={`Archive (${archived.length})`} action={
          <button className="btn-plain btn-sm" onClick={() => setShowArchived(!showArchived)}>
            {showArchived ? "Hide" : "Show"}
          </button>
        }>
          {showArchived && (
            <div className="tbl-scroll">
              <table className="tbl">
                <tbody>
                  {archived.map((e) => (
                    <tr key={e.id}>
                      <td>{fmtDate(e.event_date)}</td>
                      <td><b>{e.title}</b></td>
                      <td>{e.details}</td>
                      <td style={{ textAlign: "right" }}>
                        <button className="btn-plain btn-sm" onClick={() => restore(e)}>Restore</button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {!showArchived && <p style={{ fontSize: 13, color: "var(--muted)" }}>Archived events are kept forever and can be restored any time.</p>}
        </Card>
      )}
      {(adding || editing) && (
        <Modal title={editing ? "Edit event" : "Add event"} onClose={() => { setAdding(false); setEditing(null); }}>
          <form onSubmit={saveEvent}>
            <label>Title</label>
            <input required value={title} onChange={(e) => setTitle(e.target.value)} />
            <label>Date</label>
            <input type="date" required value={date} onChange={(e) => setDate(e.target.value)} />
            <label>Details (optional)</label>
            <textarea rows={3} value={details} onChange={(e) => setDetails(e.target.value)} />
            {err && <div className="form-error">{err}</div>}
            <button className="btn-gold">{editing ? "Save changes" : "Save event"}</button>
          </form>
        </Modal>
      )}
    </div>
  );
}
