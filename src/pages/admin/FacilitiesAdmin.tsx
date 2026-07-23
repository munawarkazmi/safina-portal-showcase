import { FormEvent, useEffect, useState } from "react";
import { supabase } from "../../lib/supabase";
import { Facility, FacilitySlot, WEEKDAYS, fmtTime, todayISO } from "../../lib/types";
import { Card, Spinner, Empty, Badge, Modal } from "../../components/ui";

export default function FacilitiesAdmin() {
  const [facilities, setFacilities] = useState<Facility[] | null>(null);
  const [slots, setSlots] = useState<FacilitySlot[]>([]);
  const [subCounts, setSubCounts] = useState<Record<string, number>>({});
  const [todayTickets, setTodayTickets] = useState<any[]>([]);
  const [modal, setModal] = useState<{ facility?: Facility } | null>(null);
  const [slotModal, setSlotModal] = useState<Facility | null>(null);

  async function load() {
    const [f, s, subs, t] = await Promise.all([
      supabase.from("facilities").select("*").order("name"),
      supabase.from("facility_slots").select("*").eq("archived", false).order("weekday").order("start_time"),
      supabase.from("facility_subscriptions").select("facility_id, quantity").is("ended_on", null),
      supabase.from("facility_tickets").select("*, facilities(name), profiles:student_id(full_name)")
        .eq("on_date", todayISO()).eq("status", "active").order("start_time"),
    ]);
    setFacilities((f.data as Facility[]) ?? []);
    setSlots((s.data as FacilitySlot[]) ?? []);
    const counts: Record<string, number> = {};
    ((subs.data as any[]) ?? []).forEach((r) => { counts[r.facility_id] = (counts[r.facility_id] ?? 0) + (r.quantity ?? 1); });
    setSubCounts(counts);
    setTodayTickets((t.data as any[]) ?? []);
  }
  useEffect(() => { load(); }, []);

  async function removeSlot(id: string) {
    if (!window.confirm("Remove this slot from booking? Ticket history is kept, and already-booked appointments stay valid.")) return;
    await supabase.from("facility_slots").update({ archived: true }).eq("id", id);
    load();
  }

  if (!facilities) return <Spinner />;

  return (
    <div>
      <h1 className="page-title">Facilities</h1>
      <p className="page-sub">Set up what can be availed, its price, and its capacity. Students book instantly, first come first served.</p>

      <Card title="Today's booked sessions">
        {todayTickets.length === 0 && <Empty text="No sessions booked for today." />}
        {todayTickets.map((t) => (
          <div className="tt-slot" key={t.id}>
            <span className="tt-time">{fmtTime(t.start_time)}</span>
            <span className="tt-name"><b>{t.profiles?.full_name}</b> · {t.facilities?.name} · code <b>{t.code}</b></span>
            <button className="btn-plain btn-sm" onClick={async () => {
              await supabase.from("facility_tickets").update({ status: "used" }).eq("id", t.id); load();
            }}>Mark used</button>
          </div>
        ))}
      </Card>

      <Card title="All facilities" action={<button className="btn-navy btn-sm" onClick={() => setModal({})}>New facility</button>}>
        {facilities.length === 0 && <Empty text="No facilities yet. Start with the gym, daycare, and hijama." />}
        {facilities.map((f) => (
          <div key={f.id} style={{ borderBottom: "1px solid var(--line)", padding: "14px 0" }}>
            <div className="card-head" style={{ marginBottom: 6 }}>
              <h2 style={{ fontSize: 18 }}>
                {f.name} {!f.active && <Badge tone="red">inactive</Badge>}{" "}
                <Badge tone="grey">{f.kind === "subscription" ? "monthly" : "per session"}</Badge>{" "}
                <Badge tone="gold">Rs {f.price}{f.member_price != null ? ` / Rs ${f.member_price} enrolled` : ""}</Badge>
                {f.kind === "subscription" && f.capacity != null && (
                  <> <Badge tone="navy">{subCounts[f.id] ?? 0}/{f.capacity} subscribed</Badge></>
                )}
              </h2>
              <div className="row-actions">
                {f.kind === "session" && <button className="btn-plain btn-sm" onClick={() => setSlotModal(f)}>Add slot</button>}
                <button className="btn-plain btn-sm" onClick={() => setModal({ facility: f })}>Edit</button>
              </div>
            </div>
            {f.kind === "session" && slots.filter((s) => s.facility_id === f.id).map((s) => (
              <div className="tt-slot" key={s.id}>
                <span className="tt-time">{WEEKDAYS[s.weekday].slice(0, 3)} · {fmtTime(s.start_time)} – {fmtTime(s.end_time)}</span>
                <span className="tt-name">capacity {s.capacity}</span>
                <button className="btn-danger btn-sm" onClick={() => removeSlot(s.id)}>Remove</button>
              </div>
            ))}
          </div>
        ))}
      </Card>

      {modal && (
        <FacilityModal facility={modal.facility}
          onClose={() => setModal(null)}
          onSaved={() => { setModal(null); load(); }} />
      )}
      {slotModal && (
        <SlotModal facility={slotModal}
          onClose={() => setSlotModal(null)}
          onSaved={() => { setSlotModal(null); load(); }} />
      )}
    </div>
  );
}

function FacilityModal({ facility, onClose, onSaved }: { facility?: Facility; onClose: () => void; onSaved: () => void }) {
  const [name, setName] = useState(facility?.name ?? "");
  const [kind, setKind] = useState(facility?.kind ?? "subscription");
  const [details, setDetails] = useState(facility?.details ?? "");
  const [price, setPrice] = useState(facility ? String(facility.price) : "0");
  const [memberPrice, setMemberPrice] = useState(facility?.member_price == null ? "" : String(facility.member_price));
  const [capacity, setCapacity] = useState(facility?.capacity == null ? "" : String(facility.capacity));
  const [unitLabel, setUnitLabel] = useState(facility?.unit_label ?? "");
  const [active, setActive] = useState(facility?.active ?? true);
  const [err, setErr] = useState("");

  async function save(e: FormEvent) {
    e.preventDefault(); setErr("");
    const row = {
      name, kind, details, price: Number(price) || 0,
      member_price: memberPrice === "" ? null : Number(memberPrice),
      capacity: capacity === "" ? null : Number(capacity),
      unit_label: kind === "subscription" && unitLabel.trim() !== "" ? unitLabel.trim().toLowerCase() : null,
      active,
    };
    const { error } = facility
      ? await supabase.from("facilities").update(row).eq("id", facility.id)
      : await supabase.from("facilities").insert(row);
    if (error) { setErr(error.message); return; }
    onSaved();
  }

  return (
    <Modal title={facility ? `Edit: ${facility.name}` : "New facility"} onClose={onClose}>
      <form onSubmit={save}>
        <label>Name</label>
        <input required value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Gym" />
        <label>Type</label>
        <select value={kind} onChange={(e) => setKind(e.target.value as any)} disabled={!!facility}>
          <option value="subscription">Monthly subscription (gym, daycare)</option>
          <option value="session">Bookable sessions (hijama)</option>
        </select>
        <label>Details (optional)</label>
        <textarea rows={2} value={details} onChange={(e) => setDetails(e.target.value)} />
        <div className="form-row">
          <div>
            <label>Standard price (Rs)</label>
            <input type="number" min="0" value={price} onChange={(e) => setPrice(e.target.value)} />
          </div>
          <div>
            <label>Enrolled-family price (optional)</label>
            <input type="number" min="0" value={memberPrice} onChange={(e) => setMemberPrice(e.target.value)} placeholder="same as standard" />
          </div>
        </div>
        {kind === "subscription" && (
          <>
            <label>Charged per… (optional, e.g. "child" — makes the price per unit and lets families choose how many)</label>
            <input value={unitLabel} onChange={(e) => setUnitLabel(e.target.value)} placeholder="leave empty for a simple per-person subscription" />
            <label>Capacity ({unitLabel.trim() ? `total ${unitLabel.trim()}s` : "max subscribers"}, empty = unlimited)</label>
            <input type="number" min="1" value={capacity} onChange={(e) => setCapacity(e.target.value)} />
          </>
        )}
        {facility && (
          <label className="inline-check">
            <input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} />
            Facility is open for booking
          </label>
        )}
        {err && <div className="form-error">{err}</div>}
        <button className="btn-gold">{facility ? "Save changes" : "Create facility"}</button>
      </form>
    </Modal>
  );
}

function SlotModal({ facility, onClose, onSaved }: { facility: Facility; onClose: () => void; onSaved: () => void }) {
  const [wd, setWd] = useState(0);
  const [t1, setT1] = useState("09:00");
  const [t2, setT2] = useState("09:30");
  const [cap, setCap] = useState("1");
  const [err, setErr] = useState("");

  async function save(e: FormEvent) {
    e.preventDefault(); setErr("");
    if (t2 <= t1) { setErr("The end time must be after the start time."); return; }
    const { error } = await supabase.from("facility_slots").insert({
      facility_id: facility.id, weekday: wd, start_time: t1, end_time: t2, capacity: Number(cap) || 1,
    });
    if (error) { setErr(error.message); return; }
    onSaved();
  }

  return (
    <Modal title={`Add slot: ${facility.name}`} onClose={onClose}>
      <form onSubmit={save}>
        <label>Day</label>
        <select value={wd} onChange={(e) => setWd(Number(e.target.value))}>
          {WEEKDAYS.map((d, i) => <option key={d} value={i}>{d}</option>)}
        </select>
        <div className="form-row">
          <div>
            <label>Starts</label>
            <input type="time" required value={t1} onChange={(e) => setT1(e.target.value)} />
          </div>
          <div>
            <label>Ends</label>
            <input type="time" required value={t2} onChange={(e) => setT2(e.target.value)} />
          </div>
        </div>
        <label>Capacity (people per slot)</label>
        <input type="number" min="1" value={cap} onChange={(e) => setCap(e.target.value)} />
        {err && <div className="form-error">{err}</div>}
        <button className="btn-gold">Add slot</button>
      </form>
    </Modal>
  );
}
