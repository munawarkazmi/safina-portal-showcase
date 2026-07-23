import { useEffect, useState } from "react";
import { supabase } from "../../lib/supabase";
import { useAuth } from "../../auth/AuthContext";
import { MONTHS, fmtDate } from "../../lib/types";
import { Card, Spinner, Empty, Badge, statusTone } from "../../components/ui";
import { openSlipPDF } from "../../lib/slip";

export default function MyPay() {
  const { profile } = useAuth();
  const [slips, setSlips] = useState<any[] | null>(null);
  const [attendance, setAttendance] = useState<any[]>([]);

  useEffect(() => {
    (async () => {
      const [sl, att] = await Promise.all([
        supabase.from("salary_slips")
          .select("*, payroll_runs!inner(month, year, finalized)")
          .eq("staff_id", profile!.id).eq("payroll_runs.finalized", true),
        supabase.from("staff_attendance").select("*")
          .eq("staff_id", profile!.id).order("on_date", { ascending: false }).limit(40),
      ]);
      const list = ((sl.data as any[]) ?? []).sort((a, b) =>
        (b.payroll_runs.year - a.payroll_runs.year) || (b.payroll_runs.month - a.payroll_runs.month));
      setSlips(list);
      setAttendance((att.data as any[]) ?? []);
    })();
  }, [profile]);

  if (!slips) return <Spinner />;

  return (
    <div>
      <h1 className="page-title">My pay</h1>
      <p className="page-sub">Your finalized salary slips and your recorded attendance.</p>
      <Card title="Salary slips">
        {slips.length === 0 && <Empty text="No finalized salary slips yet. They appear here once the office finalizes a month's payroll." />}
        <div className="tbl-scroll">
          {slips.length > 0 && (
            <table className="tbl">
              <thead><tr><th>Month</th><th>Deduction</th><th>Net pay</th><th /></tr></thead>
              <tbody>
                {slips.map((s) => {
                  const period = `${MONTHS[s.payroll_runs.month - 1]} ${s.payroll_runs.year}`;
                  return (
                    <tr key={s.id}>
                      <td><b>{period}</b></td>
                      <td>{Number(s.deduction) > 0 ? `− Rs ${Number(s.deduction).toLocaleString()}` : "-"}</td>
                      <td><b>Rs {Number(s.net_pay).toLocaleString()}</b></td>
                      <td>
                        <button className="btn-plain btn-sm"
                          onClick={() => openSlipPDF(s, profile!.full_name, profile!.role, period)}>
                          Slip PDF
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      </Card>
      <Card title="My recent attendance">
        {attendance.length === 0 && <Empty text="No attendance recorded yet." />}
        <div className="tbl-scroll">
          {attendance.length > 0 && (
            <table className="tbl">
              <tbody>
                {attendance.map((a) => (
                  <tr key={a.id}>
                    <td>{fmtDate(a.on_date)}</td>
                    <td><Badge tone={statusTone(a.status)}>{a.status}</Badge></td>
                    <td>{a.minutes_taught != null ? `${a.minutes_taught} min` : ""}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </Card>
    </div>
  );
}
