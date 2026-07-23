import { useEffect, useState } from "react";
import { supabase } from "../../lib/supabase";
import { useAuth } from "../../auth/AuthContext";
import { Facility, fmtDate, fmtRoll, fmtTime, todayISO } from "../../lib/types";
import { Card, Spinner, Empty, Badge } from "../../components/ui";
import { ContentCards, NoticeList, useNotices } from "../../components/DashboardExtras";

interface Member {
  student_id: string; full_name: string; roll_no: number | null; roll_year: number | null; phone: string;
  quantity: number; recurring: boolean; started_on: string; expires_on: string | null;
  trial: boolean; locked_from: string | null; suspended: boolean; has_unpaid: boolean;
}
interface SessionRow {
  ticket_id: string; code: string; full_name: string; roll_no: number | null; roll_year: number | null;
  start_time: string; end_time: string; status: string;
}

function daysUntil(iso: string): number {
  return Math.ceil((new Date(iso + "T00:00:00").getTime() - new Date(new Date().toDateString()).getTime()) / 86400000);
}

export default function FacilityStaffDashboard() {
  const { profile } = useAuth();
  const [facilities, setFacilities] = useState<Facility[] | null>(null);
  const notices = useNotices();

  useEffect(() => {
    (async () => {
      if (!profile) return;
      const { data } = await supabase.from("facility_staff")
        .select("facility_id, facilities(*)").eq("staff_id", profile.id);
      setFacilities(((data as any[]) ?? []).map((r) => r.facilities).filter(Boolean));
    })();
  }, [profile]);

  if (!facilities) return <Spinner />;

  return (
    <div>
      <h1 className="page-title">Assalamu alaikum, {profile?.full_name.split(" ")[0] || ""}</h1>
      <p className="page-sub">Your facility at a glance: members, payments, and who is due to walk in.</p>
      <ContentCards />
      <NoticeList notices={notices} />
      {facilities.length === 0 && (
        <Card><Empty text="No facility has been assigned to you yet. Ask the office to assign one on your profile." /></Card>
      )}
      {facilities.map((f) => (
        <div key={f.id}>
          {f.kind === "subscription"
            ? <MembersCard facility={f} />
            : <SessionsCard facility={f} />}
        </div>
      ))}
    </div>
  );
}

function MembersCard({ facility }: { facility: Facility }) {
  const [members, setMembers] = useState<Member[] | null>(null);
  const [err, setErr] = useState("");

  useEffect(() => {
    supabase.rpc("facility_members", { p_facility: facility.id }).then(({ data, error }) => {
      if (error) { setErr(error.message); setMembers([]); return; }
      setMembers((data as Member[]) ?? []);
    });
  }, [facility.id]);

  if (!members) return <Spinner />;
  const today = todayISO();
  const units = members.reduce((a, m) => a + m.quantity, 0);

  return (
    <Card title={`${facility.name} · members`} action={
      facility.capacity != null
        ? <Badge tone="navy">{units}/{facility.capacity} places taken</Badge>
        : <Badge tone="navy">{members.length} member{members.length === 1 ? "" : "s"}</Badge>
    }>
      {err && <div className="form-error" style={{ marginBottom: 10 }}>{err}</div>}
      {members.length === 0 && <Empty text="No members yet." />}
      <div className="tbl-scroll">
        {members.length > 0 && (
          <table className="tbl">
            <thead><tr><th>Member</th><th>Phone</th>{facility.unit_label && <th>{facility.unit_label}s</th>}<th>Fees</th><th>Plan</th></tr></thead>
            <tbody>
              {members.map((m) => {
                const inTrial = m.trial && m.locked_from != null && today < m.locked_from;
                const daysLeft = m.expires_on ? daysUntil(m.expires_on) : null;
                return (
                  <tr key={m.student_id}>
                    <td>
                      <b>{m.full_name}</b>
                      <div style={{ fontSize: 12, color: "var(--muted)" }}>{fmtRoll(m.roll_no, m.roll_year)}</div>
                    </td>
                    <td>{m.phone}</td>
                    {facility.unit_label && <td>{m.quantity}</td>}
                    <td>
                      {m.suspended ? <Badge tone="red">account on hold</Badge>
                        : m.has_unpaid ? <Badge tone="red">fees unpaid</Badge>
                        : <Badge tone="green">fees clear</Badge>}
                    </td>
                    <td>
                      {inTrial && <><Badge tone="grey">trial until {fmtDate(m.locked_from!)}</Badge>{" "}</>}
                      {m.recurring
                        ? <Badge tone="green">renews monthly</Badge>
                        : m.expires_on
                          ? <Badge tone={daysLeft != null && daysLeft <= 5 ? "gold" : "grey"}>
                              ends {fmtDate(m.expires_on)}{daysLeft != null && daysLeft >= 0 ? ` · ${daysLeft} day${daysLeft === 1 ? "" : "s"} left` : ""}
                            </Badge>
                          : null}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
      <p style={{ fontSize: 12.5, color: "var(--muted)", marginTop: 8 }}>
        "Ends" members with few days left may want to renew: a friendly reminder from you helps.
        Payments themselves are handled by the accounts office.
      </p>
    </Card>
  );
}

function SessionsCard({ facility }: { facility: Facility }) {
  const [date, setDate] = useState(todayISO());
  const [rows, setRows] = useState<SessionRow[] | null>(null);
  const [err, setErr] = useState("");

  async function load() {
    const { data, error } = await supabase.rpc("facility_sessions", { p_facility: facility.id, p_date: date });
    if (error) { setErr(error.message); setRows([]); return; }
    setRows((data as SessionRow[]) ?? []);
  }
  useEffect(() => { setRows(null); load(); }, [facility.id, date]);

  async function markUsed(t: SessionRow) {
    if (!window.confirm(`Mark ${t.full_name}'s ${fmtTime(t.start_time)} appointment as attended?`)) return;
    setErr("");
    const { error } = await supabase.rpc("mark_ticket_used", { p_ticket: t.ticket_id });
    if (error) { setErr(error.message); return; }
    load();
  }

  return (
    <Card title={`${facility.name} · appointments`} action={
      <input type="date" value={date} onChange={(e) => setDate(e.target.value)} style={{ width: "auto" }} />
    }>
      {err && <div className="form-error" style={{ marginBottom: 10 }}>{err}</div>}
      {rows === null ? <Spinner /> : (
        <>
          {rows.length === 0 && <Empty text="No appointments on this date." />}
          <div className="tbl-scroll">
            {rows.length > 0 && (
              <table className="tbl">
                <thead><tr><th>Time</th><th>Member</th><th>Code</th><th>Status</th><th /></tr></thead>
                <tbody>
                  {rows.map((t) => (
                    <tr key={t.ticket_id}>
                      <td>{fmtTime(t.start_time)} – {fmtTime(t.end_time)}</td>
                      <td><b>{t.full_name}</b><div style={{ fontSize: 12, color: "var(--muted)" }}>{fmtRoll(t.roll_no, t.roll_year)}</div></td>
                      <td><b>{t.code}</b></td>
                      <td><Badge tone={t.status === "active" ? "gold" : t.status === "used" ? "green" : "grey"}>{t.status}</Badge></td>
                      <td>{t.status === "active" && (
                        <button className="btn-navy btn-sm" onClick={() => markUsed(t)}>Mark attended</button>
                      )}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </>
      )}
    </Card>
  );
}
