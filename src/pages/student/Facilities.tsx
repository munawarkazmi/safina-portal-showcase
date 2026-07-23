import { useEffect, useState } from "react";
import { supabase } from "../../lib/supabase";
import { useAuth } from "../../auth/AuthContext";
import { Facility, FacilitySlot, Subscription, Ticket, WEEKDAYS, fmtDate, fmtTime, todayISO } from "../../lib/types";
import { Card, Spinner, Empty, Badge, Modal, statusTone } from "../../components/ui";

function daysUntil(iso: string): number {
  return Math.ceil((new Date(iso + "T00:00:00").getTime() - new Date(new Date().toDateString()).getTime()) / 86400000);
}
function dayBefore(iso: string): string {
  const d = new Date(iso + "T00:00:00");
  d.setDate(d.getDate() - 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export default function StudentFacilities() {
  const { profile } = useAuth();
  const [facilities, setFacilities] = useState<Facility[] | null>(null);
  const [slots, setSlots] = useState<FacilitySlot[]>([]);
  const [subs, setSubs] = useState<Subscription[]>([]);
  const [subCounts, setSubCounts] = useState<Record<string, number>>({});
  const [tickets, setTickets] = useState<Ticket[]>([]);
  const [booking, setBooking] = useState<Facility | null>(null);
  const [showTicket, setShowTicket] = useState<Ticket | null>(null);
  const [subFor, setSubFor] = useState<Facility | null>(null);
  const [notice, setNotice] = useState<{ title: string; lines: string[] } | null>(null);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);

  async function load() {
    const [f, s, mySubs, counts, t] = await Promise.all([
      supabase.from("facilities").select("*").eq("active", true).order("name"),
      supabase.from("facility_slots").select("*").eq("archived", false).order("weekday").order("start_time"),
      supabase.from("facility_subscriptions").select("*").eq("student_id", profile!.id).is("ended_on", null),
      supabase.rpc("facility_counts"),
      supabase.from("facility_tickets").select("*, facilities(name)").eq("student_id", profile!.id).order("on_date", { ascending: false }).limit(20),
    ]);
    setFacilities((f.data as Facility[]) ?? []);
    setSlots((s.data as FacilitySlot[]) ?? []);
    setSubs((mySubs.data as Subscription[]) ?? []);
    const cm: Record<string, number> = {};
    ((counts.data as any[]) ?? []).forEach((r) => { cm[r.facility_id] = r.subscribers; });
    setSubCounts(cm);
    setTickets((t.data as Ticket[]) ?? []);
  }
  useEffect(() => { if (profile) load(); }, [profile]);

  async function subscribe(f: Facility, qty: number, recurring: boolean) {
    setErr(""); setBusy(true);
    const { data, error } = await supabase.rpc("set_subscription", { p_facility: f.id, p_on: true, p_qty: qty, p_recurring: recurring });
    setBusy(false);
    if (error) { setErr(error.message); return; }
    setSubFor(null);
    const r: any = data;
    if (r?.status === "subscribed") {
      const lines: string[] = [];
      if (r.trial) {
        lines.push(`You can cancel free of charge up to and including ${fmtDate(r.cancellable_until)} (3 days).`);
        lines.push("After that, the subscription locks for the month and the remaining days of this month are billed, counted from the day the trial ends. This trial is one time only: if you cancel, you will not get another trial for this facility.");
      } else {
        lines.push("You have used your trial for this facility before, so this subscription is locked until the end of the month.");
        if (r.charged != null) {
          lines.push(`Rs ${Number(r.charged).toLocaleString()} for the remaining days of this month has been added to your bills, payable in cash by ${fmtDate(r.charge_due)}.`);
        }
      }
      lines.push(r.recurring
        ? "From next month it is on your normal monthly bill, and renews automatically until you leave."
        : `It ends on ${fmtDate(r.expires_on)}. A renew button appears in the last 5 days.`);
      setNotice({ title: `Subscribed to ${f.name}`, lines });
    } else if (r?.status === "updated") {
      const lines: string[] = [r.recurring
        ? "Your subscription now renews automatically every month."
        : `Your subscription will not renew. It ends on ${fmtDate(r.expires_on)}.`];
      if (r.charged != null) {
        lines.push(`Rs ${Number(r.charged).toLocaleString()} for the extra places this month has been added to your bills, payable by ${fmtDate(r.charge_due)}.`);
      }
      setNotice({ title: `${f.name} updated`, lines });
    }
    load();
  }

  async function leaveSub(f: Facility, mySub: Subscription) {
    const inTrial = mySub.trial && mySub.locked_from != null && todayISO() < mySub.locked_from;
    const msg = inTrial
      ? `End ${f.name} now? You are inside your 3-day trial, so nothing is charged. Your one-time trial for this facility will be used.`
      : `Leave ${f.name}? Subscriptions are locked for the month once the trial passes: it stays until the end of the month (already billed) and will not renew after that.`;
    if (!window.confirm(msg)) return;
    setErr(""); setBusy(true);
    const { data, error } = await supabase.rpc("set_subscription", { p_facility: f.id, p_on: false, p_qty: 1, p_recurring: true });
    setBusy(false);
    if (error) { setErr(error.message); return; }
    const r: any = data;
    if (r?.status === "ended_now") {
      setNotice({ title: `${f.name} ended`, lines: ["Your subscription has ended. Nothing goes on your bill."] });
    } else if (r?.status === "ends_month_end") {
      setNotice({ title: `${f.name} will not renew`, lines: [`It stays active until ${fmtDate(r.ends_on)}, then ends on its own.`] });
    }
    load();
  }

  async function renew(f: Facility) {
    setErr(""); setBusy(true);
    const { data, error } = await supabase.rpc("renew_subscription", { p_facility: f.id });
    setBusy(false);
    if (error) { setErr(error.message); return; }
    setNotice({ title: `${f.name} renewed`, lines: [`Your subscription now runs until ${fmtDate((data as any)?.expires_on)}.`] });
    load();
  }

  async function cancelTicket(t: Ticket) {
    if (!window.confirm("Cancel this booking? Your slot will be released for someone else.")) return;
    setErr("");
    const { error } = await supabase.rpc("cancel_ticket", { p_ticket: t.id });
    if (error) { setErr(error.message); return; }
    load();
  }

  if (!facilities) return <Spinner />;
  const mySubIds = new Set(subs.map((s) => s.facility_id));
  const activeTickets = tickets.filter((t) => t.status === "active");
  const price = (f: Facility) => f.member_price ?? f.price;

  return (
    <div>
      <h1 className="page-title">Facilities</h1>
      <p className="page-sub">Join a facility or book a session. Whatever you use is added to your monthly fee, itemised.</p>
      {err && <div className="form-error" style={{ marginBottom: 14 }}>{err}</div>}

      {activeTickets.length > 0 && (
        <Card title="Your active tickets">
          {activeTickets.map((t) => (
            <div className="tt-slot" key={t.id}>
              <span className="tt-time">{fmtDate(t.on_date)} · {fmtTime(t.start_time)}</span>
              <span className="tt-name"><b>{(t as any).facilities?.name}</b> · code <b>{t.code}</b></span>
              <div className="row-actions">
                <button className="btn-navy btn-sm" onClick={() => setShowTicket(t)}>Show ticket</button>
                <button className="btn-danger btn-sm" onClick={() => cancelTicket(t)}>Cancel</button>
              </div>
            </div>
          ))}
        </Card>
      )}

      <div className="grid-2">
        {facilities.map((f) => {
          const mySub = subs.find((s) => s.facility_id === f.id);
          const subbed = !!mySub;
          const full = f.kind === "subscription" && f.capacity != null && (subCounts[f.id] ?? 0) >= f.capacity && !subbed;
          return (
            <Card key={f.id} title={f.name}>
              {f.details && <p style={{ fontSize: 14, color: "var(--muted)", marginBottom: 10 }}>{f.details}</p>}
              <p style={{ marginBottom: 12 }}>
                <Badge tone="gold">
                  {price(f) > 0
                    ? `Rs ${price(f)} ${f.kind === "subscription" ? `/ month${f.unit_label ? ` per ${f.unit_label}` : ""}` : "/ session"}`
                    : "Free"}
                </Badge>{" "}
                {f.kind === "subscription" && f.capacity != null && (
                  <Badge tone={full ? "red" : "grey"}>{full ? "full" : `${(subCounts[f.id] ?? 0)}/${f.capacity} places taken`}</Badge>
                )}
              </p>
              {f.kind === "subscription" ? (
                subbed ? (
                  <>
                    <div className="row-actions" style={{ marginBottom: 8 }}>
                      <Badge tone="green">
                        Subscribed{f.unit_label && (mySub!.quantity ?? 1) >= 1 ? ` · ${mySub!.quantity} ${f.unit_label}${mySub!.quantity > 1 ? "s" : ""}` : ""}
                      </Badge>
                      {mySub!.recurring
                        ? <Badge tone="navy">renews monthly</Badge>
                        : mySub!.expires_on && <Badge tone="gold">ends {fmtDate(mySub!.expires_on)}</Badge>}
                    </div>
                    {mySub!.trial && mySub!.locked_from && todayISO() < mySub!.locked_from && (
                      <p style={{ fontSize: 13, color: "var(--gold-deep)", fontWeight: 700, marginBottom: 8 }}>
                        Trial: you can cancel free of charge up to and including {fmtDate(dayBefore(mySub!.locked_from))}.
                      </p>
                    )}
                    <div className="row-actions">
                      {!mySub!.recurring && mySub!.expires_on && daysUntil(mySub!.expires_on) <= 5 && (
                        <button className="btn-gold btn-sm" disabled={busy} onClick={() => renew(f)}>Renew for next month</button>
                      )}
                      <button className="btn-plain btn-sm" disabled={busy} onClick={() => setSubFor(f)}>Change</button>
                      <button className="btn-danger btn-sm" disabled={busy} onClick={() => leaveSub(f, mySub!)}>Leave</button>
                    </div>
                  </>
                ) : (
                  <button className="btn-navy btn-sm" disabled={busy || full}
                    onClick={() => { setSubFor(f); setErr(""); }}>
                    {full ? "Currently full" : "Subscribe"}
                  </button>
                )
              ) : (
                <button className="btn-navy btn-sm" onClick={() => { setBooking(f); setErr(""); }}>Book a session</button>
              )}
            </Card>
          );
        })}
        {facilities.length === 0 && <Empty text="No facilities are open for booking yet." />}
      </div>

      {tickets.filter((t) => t.status !== "active").length > 0 && (
        <Card title="Past tickets">
          <div className="tbl-scroll">
            <table className="tbl">
              <tbody>
                {tickets.filter((t) => t.status !== "active").map((t) => (
                  <tr key={t.id}>
                    <td>{fmtDate(t.on_date)} · {fmtTime(t.start_time)}</td>
                    <td>{(t as any).facilities?.name}</td>
                    <td><Badge tone={statusTone(t.status)}>{t.status}</Badge></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {booking && (
        <BookModal facility={booking} slots={slots.filter((s) => s.facility_id === booking.id)}
          onClose={() => setBooking(null)}
          onBooked={(t) => {
            const fname = booking.name;
            setBooking(null);
            setShowTicket({ ...t, facilities: { name: fname } } as any);
            load();
          }} />
      )}
      {showTicket && <TicketModal ticket={showTicket} studentName={profile!.full_name} onClose={() => setShowTicket(null)} />}
      {subFor && (
        <SubModal facility={subFor} existing={subs.find((s) => s.facility_id === subFor.id)}
          price={price(subFor)} busy={busy}
          onClose={() => setSubFor(null)}
          onSave={(q, r) => subscribe(subFor, q, r)} />
      )}
      {notice && (
        <Modal title={notice.title} onClose={() => setNotice(null)}>
          {notice.lines.map((l, i) => <p key={i} style={{ fontSize: 14.5, marginBottom: 10 }}>{l}</p>)}
          <button className="btn-gold" onClick={() => setNotice(null)}>Understood</button>
        </Modal>
      )}
    </div>
  );
}

function nextDatesFor(weekday: number, startTime: string, count = 3): string[] {
  const out: string[] = [];
  const now = new Date();
  for (let i = 0; out.length < count && i < 28; i++) {
    const cand = new Date(now);
    cand.setDate(now.getDate() + i);
    if ((cand.getDay() + 6) % 7 !== weekday) continue;
    if (i === 0) {
      const [h, m] = startTime.split(":").map(Number);
      if (now.getHours() * 60 + now.getMinutes() >= h * 60 + m) continue; // today's slot already passed
    }
    const y = cand.getFullYear(), mo = String(cand.getMonth() + 1).padStart(2, "0"), da = String(cand.getDate()).padStart(2, "0");
    out.push(`${y}-${mo}-${da}`);
  }
  return out;
}

function BookModal({ facility, slots, onClose, onBooked }: {
  facility: Facility; slots: FacilitySlot[]; onClose: () => void; onBooked: (t: Ticket) => void;
}) {
  const [slotId, setSlotId] = useState("");
  const [date, setDate] = useState("");
  const [taken, setTaken] = useState<Record<string, number>>({});
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const slot = slots.find((s) => s.id === slotId);
  const dates = slot ? nextDatesFor(slot.weekday, slot.start_time) : [];

  useEffect(() => {
    if (!slot || dates.length === 0) { setTaken({}); return; }
    supabase.rpc("slot_counts", { p_slot: slot.id, p_dates: dates }).then(({ data }) => {
      const m: Record<string, number> = {};
      ((data as any[]) ?? []).forEach((r) => { m[r.on_date] = r.taken; });
      setTaken(m);
    });
  }, [slotId]);

  async function book() {
    if (!slotId || !date) return;
    setErr(""); setBusy(true);
    const { data, error } = await supabase.rpc("book_facility", { p_slot: slotId, p_date: date });
    setBusy(false);
    if (error) { setErr(error.message); return; }
    onBooked(data as Ticket);
  }

  return (
    <Modal title={`Book: ${facility.name}`} onClose={onClose}>
      {slots.length === 0 && <Empty text="No time slots have been set up yet. Check back soon." />}
      {slots.length > 0 && (
        <>
          <label>Choose a time slot</label>
          <select value={slotId} onChange={(e) => { setSlotId(e.target.value); setDate(""); }}>
            <option value="" disabled>Select…</option>
            {slots.map((s) => (
              <option key={s.id} value={s.id}>
                {WEEKDAYS[s.weekday]} · {fmtTime(s.start_time)} – {fmtTime(s.end_time)}
              </option>
            ))}
          </select>
          {slot && (
            <>
              <label>Choose a date</label>
              <select value={date} onChange={(e) => setDate(e.target.value)}>
                <option value="" disabled>Select…</option>
                {dates.map((d) => {
                  const left = slot.capacity - (taken[d] ?? 0);
                  return (
                    <option key={d} value={d} disabled={left <= 0}>
                      {fmtDate(d)} · {left <= 0 ? "full" : `${left} place${left === 1 ? "" : "s"} left`}
                    </option>
                  );
                })}
              </select>
            </>
          )}
          {err && <div className="form-error">{err}</div>}
          <button className="btn-gold" disabled={busy || !slotId || !date} onClick={book}>
            {busy ? "Booking…" : "Book this session"}
          </button>
          <p style={{ fontSize: 12.5, color: "var(--muted)", marginTop: 10 }}>
            First come, first served. You can cancel up to 1 hour before your appointment. Maximum 2 active bookings.
          </p>
        </>
      )}
    </Modal>
  );
}

function SubModal({ facility, existing, price, busy, onClose, onSave }: {
  facility: Facility; existing?: Subscription; price: number; busy: boolean;
  onClose: () => void; onSave: (q: number, recurring: boolean) => void;
}) {
  const [qty, setQty] = useState(existing?.quantity ?? 1);
  const [recurring, setRecurring] = useState(existing?.recurring ?? true);
  const unit = facility.unit_label;
  return (
    <Modal title={existing ? `Change: ${facility.name}` : `Subscribe: ${facility.name}`} onClose={onClose}>
      {unit && (
        <>
          <label>How many {unit}s?</label>
          <select value={qty} onChange={(e) => setQty(Number(e.target.value))}>
            {[1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((n) => <option key={n} value={n}>{n}</option>)}
          </select>
        </>
      )}
      <p style={{ fontSize: 14, margin: "12px 0" }}>
        Monthly charge: <b>Rs {(price * qty).toLocaleString()}</b>
        {unit && <span style={{ color: "var(--muted)" }}> (Rs {price.toLocaleString()} per {unit})</span>}
      </p>
      <label className="inline-check">
        <input type="checkbox" checked={recurring} onChange={(e) => setRecurring(e.target.checked)} />
        Renew automatically every month
      </label>
      <p style={{ fontSize: 12.5, color: "var(--muted)", marginTop: 8 }}>
        {recurring
          ? "It stays on your monthly bill until you leave."
          : "It ends at the end of the month unless you renew it (a renew button appears in the last 5 days)."}
      </p>
      {!existing && (
        <p style={{ fontSize: 12.5, color: "var(--muted)", marginTop: 6 }}>
          First time in this facility? You get a one-time 3-day trial: cancel within 3 days and nothing
          is charged. After 3 days the subscription locks and the rest of this month is billed for the
          days you have it. Joining mid-month without a trial is billed straight away, for the days
          left of the month.
        </p>
      )}
      <button className="btn-gold" disabled={busy} onClick={() => onSave(qty, recurring)}>
        {busy ? "Saving…" : existing ? "Save changes" : "Subscribe"}
      </button>
    </Modal>
  );
}

function TicketModal({ ticket, studentName, onClose }: { ticket: Ticket; studentName: string; onClose: () => void }) {
  return (
    <Modal title="Your ticket" onClose={onClose}>
      <div className="ticket">
        <div className="ticket-name">{studentName}</div>
        <div className="ticket-fac">{(ticket as any).facilities?.name ?? "Facility session"}</div>
        <div className="ticket-when">{fmtDate(ticket.on_date)} · {fmtTime(ticket.start_time)} – {fmtTime(ticket.end_time)}</div>
        <div className="ticket-code">{ticket.code}</div>
        <div className="ticket-note">Show this screen at the facility. Valid only while status is active.</div>
      </div>
    </Modal>
  );
}
