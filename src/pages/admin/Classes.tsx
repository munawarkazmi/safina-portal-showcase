import { FormEvent, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { supabase } from "../../lib/supabase";
import { Batch, Klass, Profile } from "../../lib/types";
import { Card, Spinner, Empty, Badge, Modal } from "../../components/ui";

export default function AdminClasses() {
  const [classes, setClasses] = useState<Klass[] | null>(null);
  const [batches, setBatches] = useState<Batch[]>([]);
  const [teachers, setTeachers] = useState<Profile[]>([]);
  const [adding, setAdding] = useState(false);

  const [name, setName] = useState("");
  const [batchId, setBatchId] = useState("");
  const [teacherId, setTeacherId] = useState("");
  const [err, setErr] = useState("");

  async function load() {
    const [c, b, t] = await Promise.all([
      supabase.from("classes").select("*, batches(label, courses(name)), teacher:profiles(full_name)").order("created_at", { ascending: false }),
      supabase.from("batches").select("*, courses(name)").eq("active", true).order("start_date", { ascending: false }),
      supabase.from("profiles").select("*").eq("role", "teacher").eq("active", true).order("full_name"),
    ]);
    setClasses((c.data as Klass[]) ?? []);
    setBatches((b.data as Batch[]) ?? []);
    setTeachers((t.data as Profile[]) ?? []);
  }
  useEffect(() => { load(); }, []);

  async function addClass(e: FormEvent) {
    e.preventDefault(); setErr("");
    const { error } = await supabase.from("classes").insert({
      name, batch_id: batchId, teacher_id: teacherId || null,
    });
    if (error) { setErr(error.message); return; }
    setAdding(false); setName(""); setBatchId(""); setTeacherId("");
    load();
  }

  if (!classes) return <Spinner />;

  return (
    <div>
      <h1 className="page-title">Classes</h1>
      <p className="page-sub">Each class belongs to a batch and has one teacher. Open a class to enrol students and set its timetable.</p>
      <Card title="All classes" action={<button className="btn-navy btn-sm" onClick={() => setAdding(true)}>New class</button>}>
        {classes.length === 0 && <Empty text="No classes yet. Create a course and a batch first, then add classes here." />}
        <div className="tbl-scroll">
          {classes.length > 0 && (
            <table className="tbl">
              <thead><tr><th>Class</th><th>Course · Batch</th><th>Teacher</th><th /></tr></thead>
              <tbody>
                {classes.map((c) => (
                  <tr key={c.id}>
                    <td><b>{c.name}</b> {!c.active && <Badge tone="red">inactive</Badge>}</td>
                    <td>{(c as any).batches?.courses?.name} · {(c as any).batches?.label}</td>
                    <td>{(c as any).teacher?.full_name ?? <Badge tone="grey">unassigned</Badge>}</td>
                    <td><Link className="btn-navy btn-sm" to={`/classes/${c.id}`}>Open</Link></td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </Card>
      {adding && (
        <Modal title="New class" onClose={() => setAdding(false)}>
          <form onSubmit={addClass}>
            <label>Class name</label>
            <input required value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Tajweed · Group A" />
            <label>Batch</label>
            <select required value={batchId} onChange={(e) => setBatchId(e.target.value)}>
              <option value="" disabled>Select a batch…</option>
              {batches.map((b) => (
                <option key={b.id} value={b.id}>{(b as any).courses?.name} · {b.label}</option>
              ))}
            </select>
            <label>Teacher</label>
            <select value={teacherId} onChange={(e) => setTeacherId(e.target.value)}>
              <option value="">Assign later</option>
              {teachers.map((t) => <option key={t.id} value={t.id}>{t.full_name}</option>)}
            </select>
            {err && <div className="form-error">{err}</div>}
            <button className="btn-gold">Create class</button>
          </form>
        </Modal>
      )}
    </div>
  );
}
