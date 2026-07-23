import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { supabase } from "../../lib/supabase";
import { useAuth } from "../../auth/AuthContext";
import { Klass } from "../../lib/types";
import { Card, Spinner, Empty, Badge } from "../../components/ui";

export default function TeacherClasses() {
  const { profile } = useAuth();
  const [classes, setClasses] = useState<(Klass & { student_count?: number })[] | null>(null);

  useEffect(() => {
    (async () => {
      if (!profile) return;
      const { data } = await supabase
        .from("classes")
        .select("*, batches(label, courses(name))")
        .eq("teacher_id", profile.id)
        .eq("active", true);
      const list = (data as Klass[]) ?? [];
      const withCounts = await Promise.all(list.map(async (c) => {
        const { count } = await supabase.from("enrollments").select("id", { count: "exact", head: true }).eq("class_id", c.id);
        return { ...c, student_count: count ?? 0 };
      }));
      setClasses(withCounts);
    })();
  }, [profile]);

  if (!classes) return <Spinner />;

  return (
    <div>
      <h1 className="page-title">My classes</h1>
      <p className="page-sub">Open a class to see students, post homework, mark attendance, and enter grades.</p>
      <Card>
        {classes.length === 0 && <Empty text="No classes have been assigned to you yet." />}
        <div className="tbl-scroll">
          {classes.length > 0 && (
            <table className="tbl">
              <thead><tr><th>Class</th><th>Batch</th><th>Students</th><th /></tr></thead>
              <tbody>
                {classes.map((c) => (
                  <tr key={c.id}>
                    <td><b>{c.name}</b></td>
                    <td>{(c as any).batches?.courses?.name} · {(c as any).batches?.label}</td>
                    <td><Badge tone="navy">{c.student_count}</Badge></td>
                    <td><Link className="btn-navy btn-sm" to={`/classes/${c.id}`}>Open</Link></td>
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
