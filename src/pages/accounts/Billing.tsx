import { FormEvent, useEffect, useState } from "react";
import { supabase } from "../../lib/supabase";
import { Facility, Invoice, InvoiceItem, MONTHS, Payment, PriceOverride, Profile, fmtDate } from "../../lib/types";
import { Card, Spinner, Empty, Badge, Modal, statusTone } from "../../components/ui";
import { downloadCSV } from "../../lib/csv";

const BASE_YEAR = new Date().getFullYear();

export default function Billing() {
  const now = new Date();
  const [month, setMonth] = useState(now.getMonth() + 1);
  const [year, setYear] = useState(now.getFullYear());
  const [invoices, setInvoices] = useState<Invoice[] | null>(null);
  const [paying, setPaying] = useState<Invoice | null>(null);
  const [viewing, setViewing] = useState<Invoice | null>(null);
  const [overridesOpen, setOverridesOpen] = useState(false);
  const [chargeOpen, setChargeOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  const [err, setErr] = useState("");

  async function load() {
    const { data } = await supabase.from("invoices")
      .select("*, profiles:student_id(full_name, email, suspended, grace_until)")
      .eq("month", month).eq("year", year)
      .order("created_at");
    setInvoices((data as Invoice[]) ?? []);
  }
  useEffect(() => { load(); }, [month, year]);

  async function generate() {
    setBusy(true); setErr(""); setMsg("");
    const { data, error } = await supabase.rpc("generate_invoices", { p_month: month, p_year: year });
    setBusy(false);
    if (error) { setErr(error.message); return; }
    setMsg(`${data} new invoice${data === 1 ? "" : "s"} generated.`);
    load();
  }

  async function grace(studentId: string) {
    setErr("");
    const { error } = await supabase.rpc("grant_grace", { p_student: studentId, p_days: 3 });
    if (error) { setErr(error.message); return; }
    setMsg("3-day access granted.");
    load();
  }

  async function waive(inv: Invoice, on: boolean) {
    const q = on
      ? `Waive this Rs ${Number(inv.amount).toLocaleString()} bill for ${(inv as any).profiles?.full_name ?? "this student"}? It stays on record as waived and is no longer owed.`
      : "Restore this waived bill? It becomes owed again.";
    if (!window.confirm(q)) return;
    setErr(""); setMsg("");
    const { error } = await supabase.rpc("waive_invoice", { p_invoice: inv.id, p_waive: on });
    if (error) { setErr(error.message); return; }
    setMsg(on ? "Bill waived." : "Bill restored.");
    load();
  }

  function exportMonth() {
    if (!invoices) return;
    const rows: (string | number)[][] = [["Student", "Email", "Amount", "Status", "Due"]];
    invoices.forEach((i) => rows.push([
      (i as any).profiles?.full_name ?? "", (i as any).profiles?.email ?? "",
      Number(i.amount), i.status, i.due_date ?? "",
    ]));
    downloadCSV(`invoices-${year}-${month}.csv`, rows);
  }

  if (!invoices) return <Spinner />;
  const totals = invoices.reduce((a, i) => {
    a.billed += Number(i.amount);
    if (i.status === "paid") a.collected += Number(i.amount);
    return a;
  }, { billed: 0, collected: 0 });

  return (
    <div>
      <h1 className="page-title">Billing</h1>
      <p className="page-sub">Monthly invoices: tuition plus facilities. Cash is recorded here; unpaid accounts suspend automatically after the 9th.</p>

      <div className="grid-3">
        <div className="stat"><div className="n">{invoices.length}</div><div className="l">Invoices this month</div></div>
        <div className="stat"><div className="n">Rs {totals.billed.toLocaleString()}</div><div className="l">Billed</div></div>
        <div className="stat"><div className="n">Rs {totals.collected.toLocaleString()}</div><div className="l">Fully collected</div></div>
      </div>

      <Card title="Invoices" action={
        <div className="row-actions">
          <select value={month} onChange={(e) => setMonth(Number(e.target.value))} style={{ width: "auto" }}>
            {MONTHS.map((m, i) => <option key={m} value={i + 1}>{m}</option>)}
          </select>
          <select value={year} onChange={(e) => setYear(Number(e.target.value))} style={{ width: "auto" }}>
            {[BASE_YEAR - 1, BASE_YEAR, BASE_YEAR + 1].map((y) => <option key={y} value={y}>{y}</option>)}
          </select>
          <button className="btn-plain btn-sm" onClick={exportMonth}>Export CSV</button>
          <button className="btn-plain btn-sm" onClick={() => setOverridesOpen(true)}>Special prices</button>
          <button className="btn-plain btn-sm" onClick={() => setChargeOpen(true)}>Add a charge</button>
          <button className="btn-navy btn-sm" disabled={busy} onClick={generate}>{busy ? "Generating…" : "Generate invoices"}</button>
        </div>
      }>
        {msg && <p style={{ color: "#22754a", fontWeight: 700, fontSize: 14, marginBottom: 10 }}>{msg}</p>}
        {err && <div className="form-error" style={{ marginBottom: 10 }}>{err}</div>}
        {invoices.length === 0 && <Empty text="No invoices for this month yet. Press Generate invoices." />}
        <div className="tbl-scroll">
          {invoices.length > 0 && (
            <table className="tbl">
              <thead><tr><th>Student</th><th>Amount</th><th>Status</th><th>Account</th><th /></tr></thead>
              <tbody>
                {invoices.map((i) => {
                  const p: any = (i as any).profiles;
                  const overdue = i.status !== "paid" && i.status !== "waived"
                    && i.due_date != null && i.due_date < new Date().toISOString().slice(0, 10);
                  return (
                    <tr key={i.id}>
                      <td><b>{p?.full_name}</b><div style={{ fontSize: 12, color: "var(--muted)" }}>{p?.email}</div></td>
                      <td>Rs {Number(i.amount).toLocaleString()}</td>
                      <td>
                        <Badge tone={overdue ? "red" : statusTone(i.status)}>{overdue ? `${i.status} · overdue` : i.status}</Badge>
                        {i.kind === "extra" && <>{" "}<Badge tone="grey">one-off</Badge></>}
                      </td>
                      <td>
                        {p?.suspended ? <Badge tone="red">suspended</Badge>
                          : p?.grace_until && p.grace_until >= new Date().toISOString().slice(0, 10)
                            ? <Badge tone="gold">grace to {fmtDate(p.grace_until)}</Badge>
                            : <Badge tone="green">ok</Badge>}
                      </td>
                      <td>
                        <div className="row-actions">
                          <button className="btn-plain btn-sm" onClick={() => setViewing(i)}>View</button>
                          {i.status !== "paid" && i.status !== "waived" && (
                            <button className="btn-navy btn-sm" onClick={() => setPaying(i)}>Record payment</button>
                          )}
                          {i.status === "unpaid" && <button className="btn-plain btn-sm" onClick={() => waive(i, true)}>Waive</button>}
                          {i.status === "waived" && <button className="btn-plain btn-sm" onClick={() => waive(i, false)}>Restore</button>}
                          {p?.suspended && <button className="btn-plain btn-sm" onClick={() => grace(i.student_id)}>Give 3 days</button>}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      </Card>

      {paying && (
        <PayModal invoice={paying} onClose={() => setPaying(null)} onSaved={() => { setPaying(null); load(); }} />
      )}
      {viewing && <InvoiceView invoice={viewing} onClose={() => setViewing(null)} onChanged={load} />}
      {overridesOpen && <OverridesModal onClose={() => setOverridesOpen(false)} />}
      {chargeOpen && <ChargeModal onClose={() => setChargeOpen(false)} onSaved={() => { setChargeOpen(false); setMsg("Charge added as a separate bill, due in 7 days."); load(); }} />}
    </div>
  );
}

function ChargeModal({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const [students, setStudents] = useState<Profile[]>([]);
  const [studentId, setStudentId] = useState("");
  const [description, setDescription] = useState("");
  const [amount, setAmount] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    supabase.from("profiles").select("*").eq("role", "student").eq("active", true).order("full_name")
      .then(({ data }) => setStudents((data as Profile[]) ?? []));
  }, []);

  async function save(e: FormEvent) {
    e.preventDefault(); setErr(""); setBusy(true);
    const { error } = await supabase.rpc("add_charge", {
      p_student: studentId, p_description: description, p_amount: Number(amount),
    });
    setBusy(false);
    if (error) { setErr(error.message); return; }
    onSaved();
  }

  return (
    <Modal title="Add a charge" onClose={onClose}>
      <p style={{ fontSize: 13.5, color: "var(--muted)", marginBottom: 6 }}>
        A one-off charge outside the monthly bill: a replacement ID card (Rs 500), a fine, or any
        other fee. It appears as its own bill, due in 7 days.
      </p>
      <form onSubmit={save}>
        <label>Student</label>
        <select required value={studentId} onChange={(e) => setStudentId(e.target.value)}>
          <option value="" disabled>Select…</option>
          {students.map((s) => <option key={s.id} value={s.id}>{s.full_name}</option>)}
        </select>
        <label>What is it for?</label>
        <input required value={description} onChange={(e) => setDescription(e.target.value)} placeholder="e.g. Replacement ID card" />
        <label>Amount (Rs)</label>
        <input type="number" min="1" required value={amount} onChange={(e) => setAmount(e.target.value)} />
        {err && <div className="form-error">{err}</div>}
        <button className="btn-gold" disabled={busy}>{busy ? "Saving…" : "Add charge"}</button>
      </form>
    </Modal>
  );
}

function PayModal({ invoice, onClose, onSaved }: { invoice: Invoice; onClose: () => void; onSaved: () => void }) {
  const [amount, setAmount] = useState(String(invoice.amount));
  const [note, setNote] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);

  async function save(e: FormEvent) {
    e.preventDefault(); setErr(""); setBusy(true);
    const { error } = await supabase.rpc("record_payment", {
      p_invoice: invoice.id, p_amount: Number(amount), p_method: "cash", p_note: note,
    });
    setBusy(false);
    if (error) { setErr(error.message); return; }
    onSaved();
  }

  return (
    <Modal title={`Record payment: ${(invoice as any).profiles?.full_name ?? ""}`} onClose={onClose}>
      <form onSubmit={save}>
        <label>Amount received (Rs) — invoice total is Rs {Number(invoice.amount).toLocaleString()}</label>
        <input type="number" min="1" required value={amount} onChange={(e) => setAmount(e.target.value)} />
        <label>Note (optional, e.g. receipt number)</label>
        <input value={note} onChange={(e) => setNote(e.target.value)} />
        {err && <div className="form-error">{err}</div>}
        <button className="btn-gold" disabled={busy}>{busy ? "Saving…" : "Record cash payment"}</button>
      </form>
    </Modal>
  );
}

function InvoiceView({ invoice, onClose, onChanged }: { invoice: Invoice; onClose: () => void; onChanged: () => void }) {
  const [items, setItems] = useState<InvoiceItem[] | null>(null);
  const [pays, setPays] = useState<Payment[]>([]);
  const [err, setErr] = useState("");

  async function load() {
    const [it, p] = await Promise.all([
      supabase.from("invoice_items").select("*").eq("invoice_id", invoice.id),
      supabase.from("payments").select("*").eq("invoice_id", invoice.id).order("received_at"),
    ]);
    setItems((it.data as InvoiceItem[]) ?? []);
    setPays((p.data as Payment[]) ?? []);
  }
  useEffect(() => { load(); }, [invoice.id]);

  async function reverse(p: Payment) {
    const note = window.prompt(`Reverse the Rs ${Number(p.amount).toLocaleString()} payment? The money trail is kept: a matching minus entry is recorded.\n\nReason (optional):`);
    if (note === null) return;
    setErr("");
    const { error } = await supabase.rpc("reverse_payment", { p_payment: p.id, p_note: note });
    if (error) { setErr(error.message); return; }
    load();
    onChanged();
  }

  return (
    <Modal title={`${MONTHS[invoice.month - 1]} ${invoice.year} · ${(invoice as any).profiles?.full_name ?? ""}`} onClose={onClose}>
      {!items ? <Spinner /> : (
        <>
          <table className="tbl">
            <tbody>
              {items.map((it) => (
                <tr key={it.id}><td>{it.description}</td><td style={{ textAlign: "right" }}>Rs {Number(it.amount).toLocaleString()}</td></tr>
              ))}
              <tr><td><b>Total</b></td><td style={{ textAlign: "right" }}><b>Rs {Number(invoice.amount).toLocaleString()}</b></td></tr>
            </tbody>
          </table>
          {pays.length > 0 && (
            <>
              <h2 style={{ fontSize: 16, margin: "16px 0 6px" }}>Payments</h2>
              <table className="tbl">
                <tbody>
                  {pays.map((p) => (
                    <tr key={p.id}>
                      <td>{new Date(p.received_at).toLocaleDateString("en-GB", { day: "numeric", month: "short" })}</td>
                      <td style={{ color: Number(p.amount) < 0 ? "#a33c3c" : "#22754a", fontWeight: 700 }}>
                        Rs {Number(p.amount).toLocaleString()}
                      </td>
                      <td style={{ fontSize: 12.5, color: "var(--muted)" }}>{p.note}</td>
                      <td style={{ textAlign: "right" }}>
                        {Number(p.amount) > 0 && (
                          <button className="btn-plain btn-sm" onClick={() => reverse(p)}>Reverse</button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </>
          )}
          {err && <div className="form-error" style={{ marginTop: 10 }}>{err}</div>}
        </>
      )}
    </Modal>
  );
}

function OverridesModal({ onClose }: { onClose: () => void }) {
  const [students, setStudents] = useState<Profile[]>([]);
  const [facilities, setFacilities] = useState<Facility[]>([]);
  const [overrides, setOverrides] = useState<PriceOverride[] | null>(null);
  const [studentId, setStudentId] = useState("");
  const [facilityId, setFacilityId] = useState("");
  const [amount, setAmount] = useState("");
  const [note, setNote] = useState("");
  const [err, setErr] = useState("");

  async function load() {
    const [s, f, o] = await Promise.all([
      supabase.from("profiles").select("*").eq("role", "student").eq("active", true).order("full_name"),
      supabase.from("facilities").select("*").order("name"),
      supabase.from("price_overrides").select("*, profiles:student_id(full_name), facilities:facility_id(name)").order("created_at", { ascending: false }),
    ]);
    setStudents((s.data as Profile[]) ?? []);
    setFacilities((f.data as Facility[]) ?? []);
    setOverrides((o.data as PriceOverride[]) ?? []);
  }
  useEffect(() => { load(); }, []);

  async function save(e: FormEvent) {
    e.preventDefault(); setErr("");
    let q = supabase.from("price_overrides").select("id").eq("student_id", studentId);
    q = facilityId ? q.eq("facility_id", facilityId) : q.is("facility_id", null);
    const { data: existing } = await q.maybeSingle();
    const row = { student_id: studentId, facility_id: facilityId || null, amount: Number(amount), note };
    const { error } = existing
      ? await supabase.from("price_overrides").update(row).eq("id", (existing as any).id)
      : await supabase.from("price_overrides").insert(row);
    if (error) { setErr(error.message); return; }
    setAmount(""); setNote("");
    load();
  }

  async function remove(o: PriceOverride) {
    if (!window.confirm("Remove this special price? The standard price applies from the next invoice.")) return;
    await supabase.from("price_overrides").delete().eq("id", o.id);
    load();
  }

  return (
    <Modal title="Special prices" onClose={onClose}>
      <p style={{ fontSize: 13.5, color: "var(--muted)", marginBottom: 6 }}>
        Set a custom price for one student: their tuition, or any facility. Use 0 to make it free.
        Applies from the next invoice generated.
      </p>
      <form onSubmit={save}>
        <label>Student</label>
        <select required value={studentId} onChange={(e) => setStudentId(e.target.value)}>
          <option value="" disabled>Select…</option>
          {students.map((s) => <option key={s.id} value={s.id}>{s.full_name}</option>)}
        </select>
        <label>Applies to</label>
        <select value={facilityId} onChange={(e) => setFacilityId(e.target.value)}>
          <option value="">Tuition (whole monthly tuition)</option>
          {facilities.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
        </select>
        <label>Custom amount (Rs)</label>
        <input type="number" min="0" required value={amount} onChange={(e) => setAmount(e.target.value)} />
        <label>Note (optional, private to staff)</label>
        <input value={note} onChange={(e) => setNote(e.target.value)} />
        {err && <div className="form-error">{err}</div>}
        <button className="btn-gold">Save special price</button>
      </form>
      {overrides && overrides.length > 0 && (
        <>
          <h2 style={{ fontSize: 17, margin: "18px 0 8px" }}>Current special prices</h2>
          <table className="tbl">
            <tbody>
              {overrides.map((o) => (
                <tr key={o.id}>
                  <td><b>{(o as any).profiles?.full_name}</b></td>
                  <td>{(o as any).facilities?.name ?? "Tuition"}</td>
                  <td>Rs {Number(o.amount).toLocaleString()}</td>
                  <td><button className="btn-danger btn-sm" onClick={() => remove(o)}>Remove</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
    </Modal>
  );
}
