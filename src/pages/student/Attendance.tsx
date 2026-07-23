import { useEffect, useState } from "react";
import { supabase } from "../../lib/supabase";
import { useAuth } from "../../auth/AuthContext";
import { Attendance, fmtDate } from "../../lib/types";
import { Card, Spinner, Empty, Badge, statusTone } from "../../components/ui";

export default function StudentAttendance() {
  const { profile } = useAuth();
  const [rows, setRows] = useState<Attendance[] | null>(null);

  useEffect(() => {
    (async () => {
      if (!profile) return;
      const { data } = await supabase
        .from("attendance")
        .select("*, classes(name)")
        .eq("student_id", profile.id)
        .order("on_date", { ascending: false })
        .limit(120);
      setRows((data as Attendance[]) ?? []);
    })();
  }, [profile]);

  if (!rows) return <Spinner />;

  const counts = { present: 0, absent: 0, late: 0, leave: 0 };
  rows.forEach((r) => { counts[r.status]++; });
  const pct = rows.length ? Math.round(((counts.present + counts.late) / rows.length) * 100) : 0;

  return (
    <div>
      <h1 className="page-title">Attendance</h1>
      <p className="page-sub">Your attendance record, as marked by your teachers.</p>
      <div className="grid-3">
        <div className="stat"><div className="n">{pct}%</div><div className="l">Attendance rate</div></div>
        <div className="stat"><div className="n">{counts.present}</div><div className="l">Days present</div></div>
        <div className="stat"><div className="n">{counts.absent + counts.leave}</div><div className="l">Days away</div></div>
      </div>
      <Card title="Record">
        {rows.length === 0 && <Empty text="No attendance has been marked yet." />}
        <div className="tbl-scroll">
          {rows.length > 0 && (
            <table className="tbl">
              <thead><tr><th>Date</th><th>Class</th><th>Status</th></tr></thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id}>
                    <td>{fmtDate(r.on_date)}</td>
                    <td>{(r as any).classes?.name}</td>
                    <td><Badge tone={statusTone(r.status)}>{r.status}</Badge></td>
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
