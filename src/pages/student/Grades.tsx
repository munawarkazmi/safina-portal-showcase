import { useEffect, useState } from "react";
import { supabase } from "../../lib/supabase";
import { useAuth } from "../../auth/AuthContext";
import { Grade, fmtDate } from "../../lib/types";
import { Card, Spinner, Empty, Badge } from "../../components/ui";

export default function StudentGrades() {
  const { profile } = useAuth();
  const [rows, setRows] = useState<Grade[] | null>(null);

  useEffect(() => {
    (async () => {
      if (!profile) return;
      const { data } = await supabase
        .from("grades")
        .select("*, homework(title, total_marks, due_date, classes(name))")
        .eq("student_id", profile.id)
        .order("graded_at", { ascending: false });
      setRows((data as Grade[]) ?? []);
    })();
  }, [profile]);

  if (!rows) return <Spinner />;

  return (
    <div>
      <h1 className="page-title">Grades</h1>
      <p className="page-sub">Marks entered by your teachers.</p>
      <Card>
        {rows.length === 0 && <Empty text="No grades have been entered yet." />}
        <div className="tbl-scroll">
          {rows.length > 0 && (
            <table className="tbl">
              <thead><tr><th>Assignment</th><th>Class</th><th>Marks</th><th>Remarks</th></tr></thead>
              <tbody>
                {rows.map((g) => {
                  const h: any = (g as any).homework;
                  const total = h?.total_marks;
                  return (
                    <tr key={g.id}>
                      <td><b>{h?.title}</b>{h?.due_date && <div style={{ fontSize: 12.5, color: "var(--muted)" }}>{fmtDate(h.due_date)}</div>}</td>
                      <td>{h?.classes?.name}</td>
                      <td><Badge tone="navy">{g.marks}{total ? ` / ${total}` : ""}</Badge></td>
                      <td>{g.remarks}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      </Card>
    </div>
  );
}
