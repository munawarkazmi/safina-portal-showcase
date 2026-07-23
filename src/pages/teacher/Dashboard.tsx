import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { supabase } from "../../lib/supabase";
import { useAuth } from "../../auth/AuthContext";
import { Slot, WEEKDAYS, fmtRoll, fmtTime, todayISO } from "../../lib/types";
import { Card, Spinner, Empty, Badge } from "../../components/ui";
import { ContentCards, NoticeList, useNotices } from "../../components/DashboardExtras";

interface ClassRow { id: string; name: string; students: { name: string; roll: number | null; rollYear: number | null }[] }

export default function TeacherDashboard() {
  const { profile } = useAuth();
  const [classRows, setClassRows] = useState<ClassRow[]>([]);
  const [studentCount, setStudentCount] = useState(0);
  const [todaySlots, setTodaySlots] = useState<Slot[]>([]);
  const [unmarked, setUnmarked] = useState<{ id: string; name: string }[]>([]);
  const [openClass, setOpenClass] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const notices = useNotices();
  const todayIdx = (new Date().getDay() + 6) % 7;

  useEffect(() => {
    (async () => {
      if (!profile) return;
      const { data: cls } = await supabase.from("classes").select("id, name").eq("teacher_id", profile.id).eq("active", true);
      const ids = (cls ?? []).map((c: any) => c.id);
      if (ids.length > 0) {
        const [enr, slots, att] = await Promise.all([
          supabase.from("enrollments").select("class_id, profiles:student_id(full_name, roll_no, roll_year)").in("class_id", ids),
          supabase.from("timetable_slots").select("*, classes(name)").in("class_id", ids).eq("weekday", todayIdx).order("start_time"),
          supabase.from("attendance").select("class_id").in("class_id", ids).eq("on_date", todayISO()),
        ]);
        const byClass: Record<string, { name: string; roll: number | null; rollYear: number | null }[]> = {};
        ((enr.data as any[]) ?? []).forEach((r) => {
          (byClass[r.class_id] ??= []).push({
            name: r.profiles?.full_name ?? "", roll: r.profiles?.roll_no ?? null, rollYear: r.profiles?.roll_year ?? null,
          });
        });
        Object.values(byClass).forEach((l) => l.sort((a, b) => a.name.localeCompare(b.name)));
        setClassRows((cls ?? []).map((c: any) => ({ id: c.id, name: c.name, students: byClass[c.id] ?? [] })));
        setStudentCount(((enr.data as any[]) ?? []).length);
        setTodaySlots((slots.data as Slot[]) ?? []);
        const marked = new Set((att.data ?? []).map((r: any) => r.class_id));
        setUnmarked((cls ?? []).filter((c: any) => !marked.has(c.id)));
      }
      setLoading(false);
    })();
  }, [profile]);

  if (loading) return <Spinner />;

  return (
    <div>
      <h1 className="page-title">Assalamu alaikum, {profile?.full_name.split(" ")[0] || "teacher"}</h1>
      <p className="page-sub">Your teaching day at a glance.</p>
      <ContentCards />
      <NoticeList notices={notices} />
      <div className="grid-3">
        <div className="stat"><div className="n">{classRows.length}</div><div className="l">Classes</div></div>
        <div className="stat"><div className="n">{studentCount}</div><div className="l">Students</div></div>
        <div className="stat"><div className="n">{unmarked.length}</div><div className="l">Attendance to mark today</div></div>
      </div>

      <Card title="Your classes">
        {classRows.length === 0 && <Empty text="No classes assigned yet." />}
        {classRows.map((c) => (
          <div key={c.id} style={{ marginBottom: 8 }}>
            <button className="class-toggle" onClick={() => setOpenClass(openClass === c.id ? null : c.id)}>
              <span className="tt-name"><b>{c.name}</b></span>
              <Badge tone="navy">{c.students.length} student{c.students.length === 1 ? "" : "s"}</Badge>
              <span className="chev">{openClass === c.id ? "▾" : "▸"}</span>
            </button>
            {openClass === c.id && (
              <div className="class-students">
                {c.students.length === 0 && <Empty text="No students enrolled yet." />}
                {c.students.map((s, i) => (
                  <div key={i} className="class-student">
                    <span>{s.name}</span>
                    {s.roll != null && <span style={{ color: "var(--muted)", fontSize: 12.5 }}>{fmtRoll(s.roll, s.rollYear)}</span>}
                  </div>
                ))}
                <Link className="btn-plain btn-sm" to={`/classes/${c.id}`} style={{ marginTop: 8, display: "inline-block" }}>
                  Open class page
                </Link>
              </div>
            )}
          </div>
        ))}
      </Card>

      <div className="grid-2">
        <Card title={`Today · ${WEEKDAYS[todayIdx]}`}>
          {todaySlots.length === 0 && <Empty text="No classes scheduled today." />}
          {todaySlots.map((s) => (
            <div className="tt-slot" key={s.id}>
              <span className="tt-time">{fmtTime(s.start_time)} – {fmtTime(s.end_time)}</span>
              <span className="tt-name">{(s as any).classes?.name}</span>
            </div>
          ))}
        </Card>
        <Card title="Attendance not yet marked today">
          {unmarked.length === 0 && <Empty text="All marked. Well done." />}
          {unmarked.map((c) => (
            <div className="tt-slot" key={c.id}>
              <span className="tt-name">{c.name}</span>
              <Link className="btn-navy btn-sm" to={`/classes/${c.id}?tab=attendance`}>Mark now</Link>
            </div>
          ))}
        </Card>
      </div>
    </div>
  );
}
