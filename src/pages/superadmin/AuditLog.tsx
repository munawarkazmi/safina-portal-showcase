import { useEffect, useState } from "react";
import { supabase } from "../../lib/supabase";
import { Card, Spinner, Empty, Badge, Modal } from "../../components/ui";

interface AuditRow {
  id: number; at: string; actor: string | null; actor_name: string;
  action: "insert" | "update" | "delete"; table_name: string; row_id: string | null;
  old_data: any; new_data: any;
}

const PAGE = 80;
const TABLE_LABEL: Record<string, string> = {
  profiles: "People", invites: "Invitations", enrollments: "Enrolments", courses: "Courses",
  batches: "Batches", classes: "Classes", timetable_slots: "Timetable", homework: "Homework",
  submissions: "Submissions", grades: "Grades", attendance: "Attendance", events: "Events",
  fee_plans: "Fee plans", invoices: "Bills", invoice_items: "Bill lines", payments: "Payments",
  payment_slips: "Payment slips", books: "Books", book_loans: "Book loans", facilities: "Facilities",
  facility_slots: "Facility slots", facility_tickets: "Facility tickets",
  facility_subscriptions: "Subscriptions", price_overrides: "Special prices", staff_pay: "Salaries",
  staff_attendance: "Staff attendance", payroll_runs: "Payroll runs", salary_slips: "Salary slips",
  person_details: "Biodata", staff_notes: "Staff notes", site_content: "Dashboard content",
  facility_staff: "Facility staff", person_documents: "Documents",
};

// Fields that best identify a row in one line
const NAME_KEYS = ["full_name", "title", "name", "label", "email", "description", "note", "key", "code"];

function summarize(r: AuditRow): string {
  const data = r.new_data ?? r.old_data ?? {};
  const nameKey = NAME_KEYS.find((k) => data[k]);
  const name = nameKey ? String(data[nameKey]).slice(0, 60) : "";
  if (r.action === "update" && r.old_data && r.new_data) {
    const changed = Object.keys(r.new_data)
      .filter((k) => k !== "updated_at" && JSON.stringify(r.old_data[k]) !== JSON.stringify(r.new_data[k]));
    return `${name || "row"} · changed: ${changed.slice(0, 5).join(", ")}${changed.length > 5 ? "…" : ""}`;
  }
  if (data.amount != null && !nameKey) return `amount Rs ${Number(data.amount).toLocaleString()}`;
  return name || (r.row_id ? `row ${r.row_id.slice(0, 8)}` : "");
}

export default function AuditLog() {
  const [rows, setRows] = useState<AuditRow[] | null>(null);
  const [table, setTable] = useState("");
  const [actor, setActor] = useState("");
  const [actors, setActors] = useState<string[]>([]);
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [detail, setDetail] = useState<AuditRow | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);

  function baseQuery() {
    let q = supabase.from("audit_log").select("*").order("at", { ascending: false });
    if (table) q = q.eq("table_name", table);
    if (actor) q = q.eq("actor_name", actor);
    if (from) q = q.gte("at", from + "T00:00:00");
    if (to) q = q.lte("at", to + "T23:59:59");
    return q;
  }

  async function load() {
    setRows(null);
    const { data } = await baseQuery().limit(PAGE + 1);
    const list = (data as AuditRow[]) ?? [];
    setHasMore(list.length > PAGE);
    setRows(list.slice(0, PAGE));
  }
  useEffect(() => { load(); }, [table, actor, from, to]);

  useEffect(() => {
    supabase.from("audit_log").select("actor_name").order("actor_name").limit(2000).then(({ data }) => {
      setActors([...new Set(((data as any[]) ?? []).map((r) => r.actor_name).filter(Boolean))]);
    });
  }, []);

  async function loadMore() {
    if (!rows || rows.length === 0) return;
    setLoadingMore(true);
    const last = rows[rows.length - 1];
    const { data } = await baseQuery().lt("at", last.at).limit(PAGE + 1);
    const list = (data as AuditRow[]) ?? [];
    setHasMore(list.length > PAGE);
    setRows([...rows, ...list.slice(0, PAGE)]);
    setLoadingMore(false);
  }

  const fmtAt = (at: string) => new Date(at).toLocaleString("en-GB", {
    day: "numeric", month: "short", hour: "2-digit", minute: "2-digit",
  });

  return (
    <div>
      <h1 className="page-title">Audit log</h1>
      <p className="page-sub">Who changed what, and when. Every addition, edit and deletion across the whole portal, newest first.</p>

      <Card title="History" action={
        <div className="row-actions">
          <select value={table} onChange={(e) => setTable(e.target.value)} style={{ width: "auto" }}>
            <option value="">Everything</option>
            {Object.entries(TABLE_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
          <select value={actor} onChange={(e) => setActor(e.target.value)} style={{ width: "auto" }}>
            <option value="">Everyone</option>
            {actors.map((a) => <option key={a} value={a}>{a}</option>)}
          </select>
          <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} style={{ width: "auto" }} />
          <input type="date" value={to} onChange={(e) => setTo(e.target.value)} style={{ width: "auto" }} />
        </div>
      }>
        {rows === null ? <Spinner /> : (
          <>
            {rows.length === 0 && <Empty text="Nothing recorded for these filters." />}
            <div className="tbl-scroll">
              {rows.length > 0 && (
                <table className="tbl">
                  <thead><tr><th>When</th><th>Who</th><th>Did what</th><th>Where</th><th>Details</th><th /></tr></thead>
                  <tbody>
                    {rows.map((r) => (
                      <tr key={r.id}>
                        <td style={{ whiteSpace: "nowrap" }}>{fmtAt(r.at)}</td>
                        <td><b>{r.actor_name || "Unknown"}</b></td>
                        <td>
                          <Badge tone={r.action === "delete" ? "red" : r.action === "insert" ? "green" : "gold"}>
                            {r.action === "insert" ? "added" : r.action === "update" ? "changed" : "deleted"}
                          </Badge>
                        </td>
                        <td>{TABLE_LABEL[r.table_name] ?? r.table_name}</td>
                        <td style={{ maxWidth: 320, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{summarize(r)}</td>
                        <td><button className="btn-plain btn-sm" onClick={() => setDetail(r)}>View</button></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
            {hasMore && (
              <button className="btn-plain btn-sm" style={{ marginTop: 12 }} disabled={loadingMore} onClick={loadMore}>
                {loadingMore ? "Loading…" : "Load older entries"}
              </button>
            )}
          </>
        )}
      </Card>

      {detail && (
        <Modal title={`${TABLE_LABEL[detail.table_name] ?? detail.table_name} · ${detail.action}`} onClose={() => setDetail(null)}>
          <p style={{ fontSize: 13, color: "var(--muted)", marginBottom: 10 }}>
            {fmtAt(detail.at)} · by <b>{detail.actor_name || "Unknown"}</b>
          </p>
          {detail.action === "update" && detail.old_data && detail.new_data ? (
            <table className="tbl">
              <thead><tr><th>Field</th><th>Before</th><th>After</th></tr></thead>
              <tbody>
                {Object.keys(detail.new_data)
                  .filter((k) => JSON.stringify(detail.old_data[k]) !== JSON.stringify(detail.new_data[k]))
                  .map((k) => (
                    <tr key={k}>
                      <td><b>{k}</b></td>
                      <td style={{ color: "#a33c3c" }}>{JSON.stringify(detail.old_data[k]) ?? ""}</td>
                      <td style={{ color: "#22754a" }}>{JSON.stringify(detail.new_data[k]) ?? ""}</td>
                    </tr>
                  ))}
              </tbody>
            </table>
          ) : (
            <pre className="audit-json">{JSON.stringify(detail.new_data ?? detail.old_data, null, 2)}</pre>
          )}
        </Modal>
      )}
    </div>
  );
}
