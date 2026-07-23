import { ChangeEvent, useEffect, useState } from "react";
import { supabase } from "../../lib/supabase";
import { AttStatus, MONTHS, Profile, fmtDate, todayISO } from "../../lib/types";
import { Card, Spinner, Empty, Badge, Modal } from "../../components/ui";
import { downloadCSV } from "../../lib/csv";
import { rs } from "../../lib/print";
import { openSlipPDF } from "../../lib/slip";

const STAFF_ROLES = ["teacher", "librarian", "accounts", "admin", "superadmin"];
const ATT: AttStatus[] = ["present", "absent", "late", "leave"];
const BASE_YEAR = new Date().getFullYear();

interface StaffRow extends Profile { pay?: { staff_type: string; monthly_salary: number; hourly_rate: number | null } }

export default function Payroll() {
  const now = new Date();
  const [month, setMonth] = useState(now.getMonth() + 1);
  const [year, setYear] = useState(now.getFullYear());
  const [divisor, setDivisor] = useState("30");
  const [staff, setStaff] = useState<StaffRow[] | null>(null);
  const [attSummary, setAttSummary] = useState<Record<string, { present: number; absent: number; late: number; leave: number; minutes: number }>>({});
  const [slips, setSlips] = useState<any[]>([]);
  const [run, setRun] = useState<any | null>(null);
  const [marking, setMarking] = useState(false);
  const [busy, setBusy] = useState("");
  const [msg, setMsg] = useState("");
  const [err, setErr] = useState("");

  const period = `${MONTHS[month - 1]} ${year}`;
  const mStart = `${year}-${String(month).padStart(2, "0")}-01`;
  const mEnd = month === 12 ? `${year + 1}-01-01` : `${year}-${String(month + 1).padStart(2, "0")}-01`;

  async function load() {
    const [p, sp, att, pr] = await Promise.all([
      supabase.from("profiles").select("*").in("role", STAFF_ROLES).eq("active", true).order("full_name"),
      supabase.from("staff_pay").select("*"),
      supabase.from("staff_attendance").select("*").gte("on_date", mStart).lt("on_date", mEnd),
      supabase.from("payroll_runs").select("*").eq("month", month).eq("year", year).maybeSingle(),
    ]);
    const payMap: Record<string, any> = {};
    ((sp.data as any[]) ?? []).forEach((r) => { payMap[r.staff_id] = r; });
    setStaff(((p.data as Profile[]) ?? []).map((s) => ({ ...s, pay: payMap[s.id] })));
    const sum: Record<string, any> = {};
    ((att.data as any[]) ?? []).forEach((r) => {
      const s = (sum[r.staff_id] ??= { present: 0, absent: 0, late: 0, leave: 0, minutes: 0 });
      s[r.status]++;
      s.minutes += r.minutes_taught ?? 0;
    });
    setAttSummary(sum);
    setRun(pr.data ?? null);
    if (pr.data) {
      const { data: sl } = await supabase.from("salary_slips")
        .select("*, profiles:staff_id(full_name, role)").eq("payroll_run_id", (pr.data as any).id)
        .order("net_pay", { ascending: false });
      setSlips((sl as any[]) ?? []);
    } else {
      setSlips([]);
    }
  }
  useEffect(() => { load(); }, [month, year]);

  /* ---------- CSV import ---------- */
  function template() {
    const rows: (string | number)[][] = [["email", "date", "status", "minutes"]];
    (staff ?? []).forEach((s) => rows.push([s.email, mStart, "present", s.pay?.staff_type === "visiting" ? 60 : ""]));
    downloadCSV("staff-attendance-template.csv", rows);
  }

  async function importCSV(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file || !staff) return;
    setErr(""); setMsg(""); setBusy("import");
    try {
      const text = await file.text();
      const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
      const header = lines[0].toLowerCase().split(",").map((h) => h.trim());
      const iEmail = header.indexOf("email"), iDate = header.indexOf("date"),
        iStatus = header.indexOf("status"), iMin = header.indexOf("minutes");
      if (iEmail < 0 || iDate < 0 || iStatus < 0) throw new Error("The file needs email, date and status columns. Download the template to see the format.");
      const emailMap: Record<string, string> = {};
      staff.forEach((s) => { emailMap[s.email.toLowerCase()] = s.id; });
      const statusMap: Record<string, AttStatus> = { p: "present", present: "present", a: "absent", absent: "absent", l: "late", late: "late", leave: "leave", lv: "leave" };
      const rows: any[] = [];
      const skipped: string[] = [];
      for (let i = 1; i < lines.length; i++) {
        const c = lines[i].split(",").map((x) => x.trim());
        const sid = emailMap[(c[iEmail] ?? "").toLowerCase()];
        const minutes = iMin >= 0 && c[iMin] ? Number(c[iMin]) : null;
        // minutes without a status (typical for visiting staff) counts as present
        const status = statusMap[(c[iStatus] ?? "").toLowerCase()] ?? (minutes != null ? "present" : undefined);
        const date = c[iDate];
        if (!sid) { skipped.push(c[iEmail] || `line ${i + 1}`); continue; }
        if (!status || !/^\d{4}-\d{2}-\d{2}$/.test(date)) { skipped.push(`line ${i + 1}`); continue; }
        rows.push({
          staff_id: sid, on_date: date, status, source: "excel",
          minutes_taught: minutes,
        });
      }
      if (rows.length === 0) throw new Error("No usable rows found in the file.");
      const { error } = await supabase.from("staff_attendance").upsert(rows, { onConflict: "staff_id,on_date" });
      if (error) throw error;
      setMsg(`${rows.length} attendance record${rows.length === 1 ? "" : "s"} imported.${skipped.length ? ` Skipped: ${skipped.slice(0, 5).join(", ")}${skipped.length > 5 ? "…" : ""}` : ""}`);
      load();
    } catch (ex: any) {
      setErr(ex.message ?? "Import failed.");
    }
    setBusy("");
  }

  /* ---------- payroll ---------- */
  async function runPayroll() {
    setErr(""); setMsg(""); setBusy("run");
    const { data, error } = await supabase.rpc("run_payroll", { p_month: month, p_year: year, p_divisor: Number(divisor) });
    setBusy("");
    if (error) { setErr(error.message); return; }
    setMsg(`Payroll calculated for ${data} staff member${data === 1 ? "" : "s"}.`);
    load();
  }

  async function finalize() {
    if (!window.confirm(`Finalize ${period}? The run locks and cannot be re-calculated.`)) return;
    setErr("");
    const { error } = await supabase.rpc("finalize_payroll", { p_month: month, p_year: year });
    if (error) { setErr(error.message); return; }
    load();
  }

  function slipPDF(slip: any) {
    openSlipPDF(slip, slip.profiles?.full_name ?? "", slip.profiles?.role ?? "", period);
  }

  function exportSlips() {
    const rows: (string | number)[][] = [["Staff", "Base", "Absences", "Lates", "Chargeable days", "Deduction", "Net pay"]];
    slips.forEach((s) => rows.push([s.profiles?.full_name ?? "", Number(s.base_salary), s.absences, s.lates, s.chargeable_days, Number(s.deduction), Number(s.net_pay)]));
    downloadCSV(`payroll-${year}-${month}.csv`, rows);
  }

  if (!staff) return <Spinner />;
  const totalNet = slips.reduce((a, s) => a + Number(s.net_pay), 0);

  return (
    <div>
      <h1 className="page-title">Payroll</h1>
      <p className="page-sub">Import staff attendance, run the month's payroll with the leave rules applied automatically, and print salary slips.</p>

      <Card title="Period">
        <div className="row-actions">
          <select value={month} onChange={(e) => setMonth(Number(e.target.value))} style={{ width: "auto" }}>
            {MONTHS.map((m, i) => <option key={m} value={i + 1}>{m}</option>)}
          </select>
          <select value={year} onChange={(e) => setYear(Number(e.target.value))} style={{ width: "auto" }}>
            {[BASE_YEAR - 1, BASE_YEAR, BASE_YEAR + 1].map((y) => <option key={y} value={y}>{y}</option>)}
          </select>
          {run?.finalized && <Badge tone="green">finalized</Badge>}
        </div>
      </Card>

      <Card title="Staff attendance for the month" action={
        <div className="row-actions">
          <button className="btn-plain btn-sm" onClick={template}>Download CSV template</button>
          <label className="btn-navy btn-sm" style={{ cursor: "pointer" }}>
            {busy === "import" ? "Importing…" : "Import CSV"}
            <input type="file" accept=".csv,text/csv" style={{ display: "none" }} onChange={importCSV} />
          </label>
          <button className="btn-plain btn-sm" onClick={() => setMarking(true)}>Mark a day manually</button>
        </div>
      }>
        {msg && <p style={{ color: "#22754a", fontWeight: 700, fontSize: 14, marginBottom: 10 }}>{msg}</p>}
        {err && <div className="form-error" style={{ marginBottom: 10 }}>{err}</div>}
        <div className="tbl-scroll">
          <table className="tbl">
            <thead><tr><th>Staff</th><th>Type</th><th>Present</th><th>Absent</th><th>Late</th><th>Leave</th><th>Minutes</th></tr></thead>
            <tbody>
              {staff.map((s) => {
                const a = attSummary[s.id];
                const visiting = s.pay?.staff_type === "visiting";
                return (
                  <tr key={s.id}>
                    <td><b>{s.full_name}</b>{!s.pay && <div style={{ fontSize: 12, color: "#a33c3c" }}>no pay set (People → Pay)</div>}</td>
                    <td>{(s.pay?.staff_type ?? "-").replace("_", " ")}</td>
                    <td>{visiting ? "-" : a?.present ?? 0}</td>
                    <td>{visiting ? "-" : a?.absent ?? 0}</td>
                    <td>{visiting ? "-" : a?.late ?? 0}</td>
                    <td>{visiting ? "-" : a?.leave ?? 0}</td>
                    <td>{visiting ? <b>{a?.minutes ?? 0}</b> : "-"}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <p style={{ fontSize: 12.5, color: "var(--muted)", marginTop: 8 }}>
          CSV columns: email, date (YYYY-MM-DD), status (present / absent / late / leave), minutes.
          For visiting staff only the minutes matter: they are paid exactly for the minutes taught, so a day with no
          minutes recorded pays nothing. Re-importing the same dates overwrites them, so corrections are easy.
        </p>
      </Card>

      <Card title="Run payroll" action={
        <div className="row-actions">
          <label style={{ margin: 0, fontSize: 12.5 }}>Per-day rate: salary ÷</label>
          <select value={divisor} onChange={(e) => setDivisor(e.target.value)} style={{ width: "auto" }} disabled={run?.finalized}>
            <option value="30">30</option>
            <option value="26">26 (working days)</option>
            <option value={String(new Date(year, month, 0).getDate())}>{new Date(year, month, 0).getDate()} (days in month)</option>
          </select>
          <button className="btn-navy btn-sm" disabled={!!busy || run?.finalized} onClick={runPayroll}>
            {busy === "run" ? "Calculating…" : run ? "Re-calculate" : "Calculate payroll"}
          </button>
          {slips.length > 0 && !run?.finalized && <button className="btn-gold btn-sm" onClick={finalize}>Finalize</button>}
          {slips.length > 0 && <button className="btn-plain btn-sm" onClick={exportSlips}>Export CSV</button>}
        </div>
      }>
        {slips.length === 0 && <Empty text="No payroll calculated for this month yet. Import attendance, then press Calculate." />}
        <div className="tbl-scroll">
          {slips.length > 0 && (
            <table className="tbl">
              <thead><tr><th>Staff</th><th>Base</th><th>Abs</th><th>Late</th><th>Chargeable</th><th>Deduction</th><th>Net pay</th><th /></tr></thead>
              <tbody>
                {slips.map((s) => {
                  const visiting = s.detail?.staff_type === "visiting";
                  return (
                    <tr key={s.id}>
                      <td>
                        <b>{s.profiles?.full_name}</b>
                        {visiting && <div style={{ fontSize: 11.5, color: "var(--muted)" }}>visiting · {s.detail?.minutes_taught ?? 0} min × {rs(s.detail?.hourly_rate ?? 0)}/hr</div>}
                      </td>
                      <td>{visiting ? "-" : rs(s.base_salary)}</td>
                      <td>{visiting ? "-" : s.absences}</td>
                      <td>{visiting ? "-" : s.lates}</td>
                      <td>{visiting ? "-" : s.chargeable_days}</td>
                      <td>{!visiting && Number(s.deduction) > 0 ? <Badge tone="red">− {rs(s.deduction)}</Badge> : "-"}</td>
                      <td><b>{rs(s.net_pay)}</b></td>
                      <td><button className="btn-plain btn-sm" onClick={() => slipPDF(s)}>Slip PDF</button></td>
                    </tr>
                  );
                })}
                <tr>
                  <td colSpan={6}><b>Total payout</b></td>
                  <td colSpan={2}><b>{rs(totalNet)}</b></td>
                </tr>
              </tbody>
            </table>
          )}
        </div>
      </Card>

      {marking && (
        <MarkDayModal staff={staff} defaultDate={todayISO() >= mStart && todayISO() < mEnd ? todayISO() : mStart}
          onClose={() => { setMarking(false); load(); }} />
      )}
    </div>
  );
}

function MarkDayModal({ staff, defaultDate, onClose }: { staff: StaffRow[]; defaultDate: string; onClose: () => void }) {
  const [date, setDate] = useState(defaultDate);
  const [marks, setMarks] = useState<Record<string, { status: AttStatus; minutes: string }>>({});
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const [err, setErr] = useState("");

  useEffect(() => {
    setLoading(true); setSaved(false);
    supabase.from("staff_attendance").select("*").eq("on_date", date).then(({ data }) => {
      const m: Record<string, { status: AttStatus; minutes: string }> = {};
      ((data as any[]) ?? []).forEach((r) => { m[r.staff_id] = { status: r.status, minutes: r.minutes_taught == null ? "" : String(r.minutes_taught) }; });
      setMarks(m);
      setLoading(false);
    });
  }, [date]);

  const visitingIds = new Set(staff.filter((s) => s.pay?.staff_type === "visiting").map((s) => s.id));

  async function save() {
    setErr(""); setBusy(true); setSaved(false);
    const rows = Object.entries(marks)
      .filter(([staff_id, v]) => !(visitingIds.has(staff_id) && v.minutes === ""))
      .map(([staff_id, v]) => ({
        staff_id, on_date: date,
        status: visitingIds.has(staff_id) ? "present" : v.status,
        source: "manual",
        minutes_taught: v.minutes === "" ? null : Number(v.minutes),
      }));
    if (rows.length === 0) { setBusy(false); setErr("Nothing to save yet."); return; }
    const { error } = await supabase.from("staff_attendance").upsert(rows, { onConflict: "staff_id,on_date" });
    setBusy(false);
    if (error) { setErr(error.message); return; }
    setSaved(true);
  }

  return (
    <Modal title="Mark staff attendance" onClose={onClose}>
      <label>Date</label>
      <input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
      {loading ? <Spinner /> : (
        <div className="tbl-scroll" style={{ marginTop: 10 }}>
          <table className="tbl">
            <tbody>
              {staff.map((s) => {
                const cur = marks[s.id];
                const visiting = s.pay?.staff_type === "visiting";
                return (
                  <tr key={s.id}>
                    <td><b>{s.full_name}</b>{visiting && <div style={{ fontSize: 11.5, color: "var(--muted)" }}>visiting · paid by minutes</div>}</td>
                    <td>
                      {visiting ? (
                        <span style={{ fontSize: 12.5, color: "var(--muted)" }}>enter minutes taught →</span>
                      ) : (
                        <div className="att-btns">
                          {ATT.map((a) => (
                            <button key={a} type="button"
                              className={`att-btn ${cur?.status === a ? `sel-${a}` : ""}`}
                              onClick={() => { setMarks({ ...marks, [s.id]: { status: a, minutes: cur?.minutes ?? "" } }); setSaved(false); }}>
                              {a}
                            </button>
                          ))}
                        </div>
                      )}
                    </td>
                    <td style={{ width: 90 }}>
                      {visiting && (
                        <input placeholder="mins" inputMode="numeric" value={cur?.minutes ?? ""}
                          onChange={(e) => { setMarks({ ...marks, [s.id]: { status: "present", minutes: e.target.value } }); setSaved(false); }} />
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {err && <div className="form-error">{err}</div>}
      {saved && <Badge tone="green">Saved</Badge>}
      <button className="btn-gold" disabled={busy || Object.keys(marks).length === 0} onClick={save}>
        {busy ? "Saving…" : "Save day"}
      </button>
    </Modal>
  );
}
