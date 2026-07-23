import { useState } from "react";
import { supabase } from "../../lib/supabase";
import { MONTHS, fmtDate, fmtTime } from "../../lib/types";
import { Card } from "../../components/ui";
import { openReport, esc, rs } from "../../lib/print";

const STAFF_ROLES = ["teacher", "librarian", "accounts", "admin", "superadmin"];

export default function Reports() {
  const now = new Date();
  const [month, setMonth] = useState(now.getMonth() + 1);
  const [year, setYear] = useState(now.getFullYear());
  const [busy, setBusy] = useState("");
  const [err, setErr] = useState("");
  const period = `${MONTHS[month - 1]} ${year}`;
  const mStart = `${year}-${String(month).padStart(2, "0")}-01`;
  const mEnd = month === 12 ? `${year + 1}-01-01` : `${year}-${String(month + 1).padStart(2, "0")}-01`;

  async function financialReport() {
    setBusy("fin"); setErr("");
    try {
      const [pay, inv, slips] = await Promise.all([
        supabase.from("payments")
          .select("amount, method, note, received_at, invoices(profiles:student_id(full_name))")
          .gte("received_at", mStart).lt("received_at", mEnd).order("received_at"),
        supabase.from("invoices").select("amount, status").eq("month", month).eq("year", year),
        supabase.from("salary_slips").select("net_pay, profiles:staff_id(full_name), payroll_runs!inner(month, year)")
          .eq("payroll_runs.month", month).eq("payroll_runs.year", year),
      ]);
      const payments = (pay.data as any[]) ?? [];
      const invoices = (inv.data as any[]) ?? [];
      const salaries = (slips.data as any[]) ?? [];
      const totalIn = payments.reduce((a, p) => a + Number(p.amount), 0);
      const totalOut = salaries.reduce((a, s) => a + Number(s.net_pay), 0);
      const billed = invoices.reduce((a, i) => a + Number(i.amount), 0);

      let html = `<h3 class="sec">Money in: fees & facilities collected</h3>`;
      if (payments.length === 0) html += `<p class="note">No payments were recorded in ${esc(period)}.</p>`;
      else {
        html += `<table><thead><tr><th>Date</th><th>Student</th><th>Method</th><th>Note</th><th class="r">Amount</th></tr></thead><tbody>`;
        payments.forEach((p) => {
          html += `<tr><td>${esc(fmtDate(p.received_at.slice(0, 10)))}</td><td>${esc(p.invoices?.profiles?.full_name)}</td><td>${esc(p.method)}</td><td>${esc(p.note)}</td><td class="r">${rs(p.amount)}</td></tr>`;
        });
        html += `<tr class="total"><td colspan="4">Total received</td><td class="r">${rs(totalIn)}</td></tr></tbody></table>`;
      }
      html += `<p class="note">Invoiced for ${esc(period)}: ${rs(billed)} · Received during ${esc(period)}: ${rs(totalIn)}</p>`;

      html += `<h3 class="sec">Money out: salaries</h3>`;
      if (salaries.length === 0) html += `<p class="note">No salary payouts recorded for ${esc(period)}.</p>`;
      else {
        html += `<table><thead><tr><th>Staff member</th><th class="r">Net pay</th></tr></thead><tbody>`;
        salaries.forEach((s) => { html += `<tr><td>${esc(s.profiles?.full_name)}</td><td class="r">${rs(s.net_pay)}</td></tr>`; });
        html += `<tr class="total"><td>Total paid out</td><td class="r">${rs(totalOut)}</td></tr></tbody></table>`;
      }
      html += `<table><tbody><tr class="total"><td>Net for ${esc(period)} (in − out)</td><td class="r">${rs(totalIn - totalOut)}</td></tr></tbody></table>`;
      openReport("Monthly Financial Report", period, html);
    } catch (e: any) { setErr(e.message ?? "Could not build the report."); }
    setBusy("");
  }

  async function salarySheet() {
    setBusy("sal"); setErr("");
    try {
      // Prefer the month's payroll run (net pay after deductions); fall back to base salaries.
      const { data: run } = await supabase.from("payroll_runs").select("*").eq("month", month).eq("year", year).maybeSingle();
      let html = `<p class="note">Present this sheet to the bank for salary deposits, or use it for cash disbursement with receiver signatures.</p>`;
      let total = 0;
      if (run) {
        const { data: sl } = await supabase.from("salary_slips")
          .select("*, profiles:staff_id(full_name, role)").eq("payroll_run_id", (run as any).id);
        const slips = (sl as any[]) ?? [];
        html += `<p class="note">Amounts are net pay from the ${(run as any).finalized ? "finalized" : "draft"} payroll run for ${esc(period)} (deductions applied).</p>`;
        html += `<table><thead><tr><th>#</th><th>Name</th><th>Designation</th><th class="r">Deduction</th><th class="r">Net pay</th><th style="width:130px">Receiver signature</th></tr></thead><tbody>`;
        slips.sort((a, b) => (a.profiles?.full_name ?? "").localeCompare(b.profiles?.full_name ?? ""))
          .forEach((s, i) => {
            total += Number(s.net_pay);
            html += `<tr><td>${i + 1}</td><td>${esc(s.profiles?.full_name)}</td><td>${esc(s.profiles?.role)}</td><td class="r">${Number(s.deduction) > 0 ? "− " + rs(s.deduction) : "-"}</td><td class="r">${rs(s.net_pay)}</td><td></td></tr>`;
          });
        html += `<tr class="total"><td colspan="4">Total</td><td class="r">${rs(total)}</td><td></td></tr></tbody></table>`;
      } else {
        const [staff, pay] = await Promise.all([
          supabase.from("profiles").select("*").in("role", STAFF_ROLES).eq("active", true).order("full_name"),
          supabase.from("staff_pay").select("*"),
        ]);
        const payMap: Record<string, any> = {};
        ((pay.data as any[]) ?? []).forEach((p) => { payMap[p.staff_id] = p; });
        const rows = ((staff.data as any[]) ?? []).filter((s) => s.role !== "superadmin" || payMap[s.id]);
        html += `<p class="note">No payroll run exists for ${esc(period)} yet: amounts shown are base salaries without deductions. Run payroll first for exact figures.</p>`;
        html += `<table><thead><tr><th>#</th><th>Name</th><th>Designation</th><th>Type</th><th class="r">Salary</th><th style="width:130px">Receiver signature</th></tr></thead><tbody>`;
        rows.forEach((s, i) => {
          const p = payMap[s.id];
          const sal = Number(p?.monthly_salary ?? 0);
          total += sal;
          html += `<tr><td>${i + 1}</td><td>${esc(s.full_name)}</td><td>${esc(s.role)}</td><td>${esc(p?.staff_type ?? "full_time").replace("_", " ")}</td><td class="r">${rs(sal)}</td><td></td></tr>`;
        });
        html += `<tr class="total"><td colspan="4">Total</td><td class="r">${rs(total)}</td><td></td></tr></tbody></table>`;
        if (rows.some((s) => !payMap[s.id])) {
          html += `<p class="note">Staff showing Rs 0 have no salary set yet: set it in People → Pay.</p>`;
        }
      }
      openReport("Staff Salary Sheet", period, html);
    } catch (e: any) { setErr(e.message ?? "Could not build the sheet."); }
    setBusy("");
  }

  async function facilitiesRoster() {
    setBusy("fac"); setErr("");
    try {
      const [fac, subs, tick, ovr] = await Promise.all([
        supabase.from("facilities").select("*").order("name"),
        supabase.from("facility_subscriptions").select("*, profiles:student_id(full_name, phone)").is("ended_on", null),
        supabase.from("facility_tickets").select("*, profiles:student_id(full_name)")
          .gte("on_date", mStart).lt("on_date", mEnd).in("status", ["active", "used"]).order("on_date"),
        supabase.from("price_overrides").select("*"),
      ]);
      const facilities = (fac.data as any[]) ?? [];
      const subscriptions = (subs.data as any[]) ?? [];
      const tickets = (tick.data as any[]) ?? [];
      const overrides = (ovr.data as any[]) ?? [];
      const ovMap: Record<string, number> = {};
      overrides.forEach((o) => { if (o.facility_id) ovMap[o.student_id + o.facility_id] = Number(o.amount); });

      let html = "";
      facilities.forEach((f) => {
        const fsubs = subscriptions.filter((s) => s.facility_id === f.id);
        const fticks = tickets.filter((t) => t.facility_id === f.id);
        if (fsubs.length === 0 && fticks.length === 0) return;
        html += `<h3 class="sec">${esc(f.name)}</h3>`;
        if (fsubs.length > 0) {
          html += `<table><thead><tr><th>#</th><th>Subscriber</th><th>Phone</th><th class="r">Qty</th><th class="r">Monthly</th><th style="width:120px">Signature</th></tr></thead><tbody>`;
          let sub_total = 0;
          fsubs.forEach((s, i) => {
            const qty = Number(s.quantity ?? 1);
            const eff = (ovMap[s.student_id + f.id] ?? Number(f.member_price ?? f.price)) * qty;
            sub_total += eff;
            html += `<tr><td>${i + 1}</td><td>${esc(s.profiles?.full_name)}</td><td>${esc(s.profiles?.phone)}</td><td class="r">${qty}</td><td class="r">${rs(eff)}</td><td></td></tr>`;
          });
          html += `<tr class="total"><td colspan="4">Subscriptions total</td><td class="r">${rs(sub_total)}</td><td></td></tr></tbody></table>`;
        }
        if (fticks.length > 0) {
          html += `<table><thead><tr><th>Date</th><th>Time</th><th>Student</th><th>Status</th><th class="r">Price</th></tr></thead><tbody>`;
          let tick_total = 0;
          fticks.forEach((t) => {
            tick_total += Number(t.price);
            html += `<tr><td>${esc(fmtDate(t.on_date))}</td><td>${esc(fmtTime(t.start_time))}</td><td>${esc(t.profiles?.full_name)}</td><td>${esc(t.status)}</td><td class="r">${rs(t.price)}</td></tr>`;
          });
          html += `<tr class="total"><td colspan="4">Sessions total</td><td class="r">${rs(tick_total)}</td></tr></tbody></table>`;
        }
      });
      if (!html) html = `<p class="note">No facility subscriptions or sessions for ${esc(period)}.</p>`;
      openReport("Facilities Report", period, html);
    } catch (e: any) { setErr(e.message ?? "Could not build the report."); }
    setBusy("");
  }

  return (
    <div>
      <h1 className="page-title">Reports</h1>
      <p className="page-sub">Branded, signature-ready documents. Each opens as a print view: choose "Save as PDF" in the print dialog to download.</p>
      <Card title="Reporting period">
        <div className="row-actions">
          <select value={month} onChange={(e) => setMonth(Number(e.target.value))} style={{ width: "auto" }}>
            {MONTHS.map((m, i) => <option key={m} value={i + 1}>{m}</option>)}
          </select>
          <select value={year} onChange={(e) => setYear(Number(e.target.value))} style={{ width: "auto" }}>
            {[year - 1, year, year + 1].filter((v, i, a) => a.indexOf(v) === i).map((y) => <option key={y} value={y}>{y}</option>)}
          </select>
        </div>
      </Card>
      <div className="grid-3">
        <Card title="Financial report">
          <p style={{ fontSize: 13.5, color: "var(--muted)", marginBottom: 14 }}>Money in (fees and facilities collected) and money out (salaries), with net total.</p>
          <button className="btn-gold" disabled={!!busy} onClick={financialReport}>{busy === "fin" ? "Building…" : "Download PDF"}</button>
        </Card>
        <Card title="Staff salary sheet">
          <p style={{ fontSize: 13.5, color: "var(--muted)", marginBottom: 14 }}>Bank deposit / cash disbursement sheet with receiver and principal signature lines.</p>
          <button className="btn-gold" disabled={!!busy} onClick={salarySheet}>{busy === "sal" ? "Building…" : "Download PDF"}</button>
        </Card>
        <Card title="Facilities report">
          <p style={{ fontSize: 13.5, color: "var(--muted)", marginBottom: 14 }}>Everyone subscribed to each facility, plus the month's booked sessions.</p>
          <button className="btn-gold" disabled={!!busy} onClick={facilitiesRoster}>{busy === "fac" ? "Building…" : "Download PDF"}</button>
        </Card>
      </div>
      {err && <div className="form-error">{err}</div>}
      <p style={{ fontSize: 13, color: "var(--muted)" }}>
        If nothing opens, allow pop-ups for this site. Staff salaries are set in People → Pay (visible only to you and the accounts officer).
      </p>
    </div>
  );
}
