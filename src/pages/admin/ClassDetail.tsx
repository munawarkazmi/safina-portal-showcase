import { FormEvent, useEffect, useState } from "react";
import { useParams } from "react-router-dom";
import { supabase } from "../../lib/supabase";
import { Enrollment, Klass, Profile, Slot, WEEKDAYS, fmtTime } from "../../lib/types";
import { Card, Spinner, Empty, Badge, Modal } from "../../components/ui";

function ClassNameEditor({ klass, onSaved }: { klass: Klass; onSaved: () => void }) {
  const [name, setName] = useState(klass.name);
  const [saved, setSaved] = useState(false);
  useEffect(() => { setName(klass.name); }, [klass.name]);
  async function save() {
    if (!name.trim() || name === klass.name) return;
    await supabase.from("classes").update({ name: name.trim() }).eq("id", klass.id);
    setSaved(true); setTimeout(() => setSaved(false), 1500);
    onSaved();
  }
  return (
    <div className="row-actions">
      <input value={name} onChange={(e) => setName(e.target.value)} style={{ maxWidth: 280 }} />
      <button type="button" className="btn-plain btn-sm" onClick={save}>Rename</button>
      {saved && <span style={{ color: "#22754a", fontWeight: 700, fontSize: 13 }}>Saved</span>}
    </div>
  );
}

export default function AdminClassDetail() {
  const { id } = useParams();
  const [klass, setKlass] = useState<Klass | null>(null);
  const [enrolled, setEnrolled] = useState<Enrollment[]>([]);
  const [students, setStudents] = useState<Profile[]>([]);
  const [teachers, setTeachers] = useState<Profile[]>([]);
  const [slots, setSlots] = useState<Slot[]>([]);
  const [err, setErr] = useState("");

  const [addStudentId, setAddStudentId] = useState("");
  const [addingSlot, setAddingSlot] = useState(false);
  const [wd, setWd] = useState(0);
  const [t1, setT1] = useState("09:00");
  const [t2, setT2] = useState("10:00");
  const [room, setRoom] = useState("");

  async function load() {
    const [c, e, st, te, sl] = await Promise.all([
      supabase.from("classes").select("*, batches(label, courses(name))").eq("id", id).single(),
      supabase.from("enrollments").select("*, profiles(id, full_name, email)").eq("class_id", id),
      supabase.from("profiles").select("*").eq("role", "student").eq("active", true).order("full_name"),
      supabase.from("profiles").select("*").eq("role", "teacher").eq("active", true).order("full_name"),
      supabase.from("timetable_slots").select("*").eq("class_id", id).order("weekday").order("start_time"),
    ]);
    setKlass(c.data as Klass);
    setEnrolled((e.data as Enrollment[]) ?? []);
    setStudents((st.data as Profile[]) ?? []);
    setTeachers((te.data as Profile[]) ?? []);
    setSlots((sl.data as Slot[]) ?? []);
  }
  useEffect(() => { load(); }, [id]);

  async function enrol(e: FormEvent) {
    e.preventDefault(); setErr("");
    if (!addStudentId) return;
    const { error } = await supabase.from("enrollments").insert({ class_id: id, student_id: addStudentId });
    if (error) { setErr(error.message); return; }
    setAddStudentId("");
    load();
  }

  async function unenrol(eid: string, name: string) {
    if (!window.confirm(`Remove ${name} from this class? Their attendance and grades history stays saved.`)) return;
    await supabase.from("enrollments").delete().eq("id", eid);
    load();
  }

  async function setTeacher(tid: string) {
    await supabase.from("classes").update({ teacher_id: tid || null }).eq("id", id);
    load();
  }

  async function addSlot(e: FormEvent) {
    e.preventDefault(); setErr("");
    if (t2 <= t1) { setErr("The end time must be after the start time."); return; }
    const { error } = await supabase.from("timetable_slots").insert({
      class_id: id, weekday: wd, start_time: t1, end_time: t2, room,
    });
    if (error) { setErr(error.message); return; }
    setAddingSlot(false); setRoom("");
    load();
  }

  async function removeSlot(sid: string) {
    await supabase.from("timetable_slots").delete().eq("id", sid);
    load();
  }

  if (!klass) return <Spinner />;
  const enrolledIds = new Set(enrolled.map((e) => (e as any).profiles?.id));
  const addable = students.filter((s) => !enrolledIds.has(s.id));

  return (
    <div>
      <h1 className="page-title">{klass.name}</h1>
      <p className="page-sub">{(klass as any).batches?.courses?.name} · {(klass as any).batches?.label}</p>

      <div className="grid-2">
        <Card title="Class settings">
          <label>Class name</label>
          <ClassNameEditor klass={klass} onSaved={load} />
          <label>Teacher</label>
          <select value={klass.teacher_id ?? ""} onChange={(e) => setTeacher(e.target.value)}>
            <option value="">No teacher assigned</option>
            {teachers.map((t) => <option key={t.id} value={t.id}>{t.full_name}</option>)}
          </select>
          <label className="inline-check">
            <input type="checkbox" checked={klass.active}
              onChange={async (e) => { await supabase.from("classes").update({ active: e.target.checked }).eq("id", klass.id); load(); }} />
            Class is active
          </label>
        </Card>
        <Card title="Weekly timetable" action={<button className="btn-navy btn-sm" onClick={() => setAddingSlot(true)}>Add slot</button>}>
          {slots.length === 0 && <Empty text="No slots yet." />}
          {slots.map((s) => (
            <div className="tt-slot" key={s.id}>
              <span className="tt-time">{WEEKDAYS[s.weekday].slice(0, 3)} · {fmtTime(s.start_time)} – {fmtTime(s.end_time)}</span>
              <span className="tt-name">{s.room}</span>
              <button className="btn-danger btn-sm" onClick={() => removeSlot(s.id)}>Remove</button>
            </div>
          ))}
        </Card>
      </div>

      <Card title={`Enrolled students (${enrolled.length})`}>
        <form onSubmit={enrol} className="row-actions" style={{ marginBottom: 14 }}>
          <select value={addStudentId} onChange={(e) => setAddStudentId(e.target.value)} style={{ maxWidth: 340 }}>
            <option value="">Select a student to enrol…</option>
            {addable.map((s) => <option key={s.id} value={s.id}>{s.full_name} · {s.email}</option>)}
          </select>
          <button className="btn-navy btn-sm" disabled={!addStudentId}>Enrol</button>
        </form>
        {err && <div className="form-error">{err}</div>}
        {enrolled.length === 0 && <Empty text="No students enrolled yet." />}
        <div className="tbl-scroll">
          {enrolled.length > 0 && (
            <table className="tbl">
              <thead><tr><th>Name</th><th>Email</th><th /></tr></thead>
              <tbody>
                {enrolled.map((e) => {
                  const p: any = (e as any).profiles;
                  return (
                    <tr key={e.id}>
                      <td><b>{p?.full_name}</b></td>
                      <td>{p?.email}</td>
                      <td><button className="btn-danger btn-sm" onClick={() => unenrol(e.id, p?.full_name ?? "this student")}>Remove</button></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
        <p style={{ marginTop: 10, fontSize: 13, color: "var(--muted)" }}>
          A student must have signed in at least once (or been added via People) to appear in this list.
        </p>
      </Card>

      {addingSlot && (
        <Modal title="Add timetable slot" onClose={() => setAddingSlot(false)}>
          <form onSubmit={addSlot}>
            <label>Day</label>
            <select value={wd} onChange={(e) => setWd(Number(e.target.value))}>
              {WEEKDAYS.map((d, i) => <option key={d} value={i}>{d}</option>)}
            </select>
            <div className="form-row">
              <div>
                <label>Starts</label>
                <input type="time" required value={t1} onChange={(e) => setT1(e.target.value)} />
              </div>
              <div>
                <label>Ends</label>
                <input type="time" required value={t2} onChange={(e) => setT2(e.target.value)} />
              </div>
            </div>
            <label>Room (optional)</label>
            <input value={room} onChange={(e) => setRoom(e.target.value)} />
            {err && <div className="form-error">{err}</div>}
            <button className="btn-gold">Add slot</button>
          </form>
        </Modal>
      )}
    </div>
  );
}
