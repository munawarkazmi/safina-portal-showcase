import { useEffect, useState } from "react";
import { supabase } from "../../lib/supabase";
import { useAuth } from "../../auth/AuthContext";
import { Slot, WEEKDAYS, fmtTime } from "../../lib/types";
import { Card, Spinner, Empty } from "../../components/ui";

export default function Timetable() {
  const { profile } = useAuth();
  const [slots, setSlots] = useState<Slot[] | null>(null);

  useEffect(() => {
    (async () => {
      if (!profile) return;
      let classIds: string[] | null = null;
      if (profile.role === "student") {
        const { data } = await supabase.from("enrollments").select("class_id").eq("student_id", profile.id);
        classIds = (data ?? []).map((r: any) => r.class_id);
      } else if (profile.role === "teacher") {
        const { data } = await supabase.from("classes").select("id").eq("teacher_id", profile.id);
        classIds = (data ?? []).map((r: any) => r.id);
      }
      let q = supabase.from("timetable_slots").select("*, classes(name)").order("start_time");
      if (classIds) {
        if (classIds.length === 0) { setSlots([]); return; }
        q = q.in("class_id", classIds);
      }
      const { data } = await q;
      setSlots((data as Slot[]) ?? []);
    })();
  }, [profile]);

  if (!slots) return <Spinner />;

  return (
    <div>
      <h1 className="page-title">Timetable</h1>
      <p className="page-sub">Your weekly class schedule.</p>
      <Card>
        {slots.length === 0 && <Empty text="No timetable has been published yet." />}
        {WEEKDAYS.map((day, i) => {
          const daySlots = slots.filter((s) => s.weekday === i);
          if (daySlots.length === 0) return null;
          return (
            <div className="tt-day" key={day}>
              <h3>{day}</h3>
              {daySlots.map((s) => (
                <div className="tt-slot" key={s.id}>
                  <span className="tt-time">{fmtTime(s.start_time)} – {fmtTime(s.end_time)}</span>
                  <span className="tt-name">{(s as any).classes?.name ?? "Class"}</span>
                  {s.room && <span className="tt-room">{s.room}</span>}
                </div>
              ))}
            </div>
          );
        })}
      </Card>
    </div>
  );
}
