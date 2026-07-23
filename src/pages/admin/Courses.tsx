import { FormEvent, useEffect, useState } from "react";
import { supabase } from "../../lib/supabase";
import { Batch, Course, fmtDate } from "../../lib/types";
import { Card, Spinner, Empty, Badge, Modal } from "../../components/ui";

export default function Courses() {
  const [courses, setCourses] = useState<Course[] | null>(null);
  const [batches, setBatches] = useState<Batch[]>([]);
  const [addingCourse, setAddingCourse] = useState(false);
  const [editingCourse, setEditingCourse] = useState<Course | null>(null);
  const [batchModal, setBatchModal] = useState<{ course: Course; batch?: Batch } | null>(null);

  async function load() {
    const [c, b] = await Promise.all([
      supabase.from("courses").select("*").order("name"),
      supabase.from("batches").select("*").order("start_date", { ascending: false }),
    ]);
    setCourses((c.data as Course[]) ?? []);
    setBatches((b.data as Batch[]) ?? []);
  }
  useEffect(() => { load(); }, []);

  if (!courses) return <Spinner />;

  return (
    <div>
      <h1 className="page-title">Courses & batches</h1>
      <p className="page-sub">A course is what you teach; a batch is one intake of it (for example, "August 2026"). Classes live inside batches.</p>
      <Card title="Courses" action={<button className="btn-navy btn-sm" onClick={() => setAddingCourse(true)}>New course</button>}>
        {courses.length === 0 && <Empty text="No courses yet. Start with the Foundation Course and Tajweed for Children." />}
        {courses.map((c) => {
          const cb = batches.filter((b) => b.course_id === c.id);
          return (
            <div key={c.id} style={{ borderBottom: "1px solid var(--line)", padding: "14px 0" }}>
              <div className="card-head" style={{ marginBottom: 6 }}>
                <h2 style={{ fontSize: 18 }}>
                  {c.name} {!c.active && <Badge tone="red">inactive</Badge>}{" "}
                  <Badge tone="grey">{c.audience === "children" ? "under 13" : "teenagers & up"}</Badge>
                </h2>
                <div className="row-actions">
                  <button className="btn-plain btn-sm" onClick={() => setBatchModal({ course: c })}>Add batch</button>
                  <button className="btn-plain btn-sm" onClick={() => setEditingCourse(c)}>Edit</button>
                </div>
              </div>
              {c.description && <p style={{ fontSize: 13.5, color: "var(--muted)", marginBottom: 8 }}>{c.description}</p>}
              {cb.length === 0
                ? <p style={{ fontSize: 13.5, color: "var(--muted)" }}>No batches yet.</p>
                : cb.map((b) => (
                  <div className="tt-slot" key={b.id}>
                    <span className="tt-name">
                      <b>{b.label}</b>
                      {b.start_date && <span style={{ color: "var(--muted)", fontSize: 13 }}> · {fmtDate(b.start_date)}{b.end_date ? ` to ${fmtDate(b.end_date)}` : ""}</span>}
                      {!b.active && <> <Badge tone="red">inactive</Badge></>}
                    </span>
                    <button className="btn-plain btn-sm" onClick={() => setBatchModal({ course: c, batch: b })}>Edit</button>
                  </div>
                ))}
            </div>
          );
        })}
      </Card>

      {(addingCourse || editingCourse) && (
        <CourseModal
          course={editingCourse ?? undefined}
          onClose={() => { setAddingCourse(false); setEditingCourse(null); }}
          onSaved={() => { setAddingCourse(false); setEditingCourse(null); load(); }}
        />
      )}
      {batchModal && (
        <BatchModal
          course={batchModal.course} batch={batchModal.batch}
          onClose={() => setBatchModal(null)}
          onSaved={() => { setBatchModal(null); load(); }}
        />
      )}
    </div>
  );
}

function CourseModal({ course, onClose, onSaved }: { course?: Course; onClose: () => void; onSaved: () => void }) {
  const [name, setName] = useState(course?.name ?? "");
  const [desc, setDesc] = useState(course?.description ?? "");
  const [aud, setAud] = useState(course?.audience ?? "teens_adults");
  const [active, setActive] = useState(course?.active ?? true);
  const [err, setErr] = useState("");

  async function save(e: FormEvent) {
    e.preventDefault(); setErr("");
    const row = { name, description: desc, audience: aud, active };
    const { error } = course
      ? await supabase.from("courses").update(row).eq("id", course.id)
      : await supabase.from("courses").insert(row);
    if (error) { setErr(error.message); return; }
    onSaved();
  }

  return (
    <Modal title={course ? `Edit: ${course.name}` : "New course"} onClose={onClose}>
      <form onSubmit={save}>
        <label>Course name</label>
        <input required value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Tajweed ul-Qur'an" />
        <label>Description (optional)</label>
        <textarea rows={2} value={desc} onChange={(e) => setDesc(e.target.value)} />
        <label>Audience</label>
        <select value={aud} onChange={(e) => setAud(e.target.value)}>
          <option value="teens_adults">Teenagers & up</option>
          <option value="children">Under 13</option>
        </select>
        {course && (
          <label className="inline-check">
            <input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} />
            Course is active
          </label>
        )}
        {err && <div className="form-error">{err}</div>}
        <button className="btn-gold">{course ? "Save changes" : "Create course"}</button>
      </form>
    </Modal>
  );
}

function BatchModal({ course, batch, onClose, onSaved }: { course: Course; batch?: Batch; onClose: () => void; onSaved: () => void }) {
  const [label, setLabel] = useState(batch?.label ?? "");
  const [start, setStart] = useState(batch?.start_date ?? "");
  const [end, setEnd] = useState(batch?.end_date ?? "");
  const [active, setActive] = useState(batch?.active ?? true);
  const [fee, setFee] = useState("");
  const [err, setErr] = useState("");

  useEffect(() => {
    if (batch) {
      supabase.from("fee_plans").select("amount").eq("batch_id", batch.id).maybeSingle()
        .then(({ data }) => { if (data) setFee(String((data as any).amount)); });
    }
  }, [batch]);

  async function save(e: FormEvent) {
    e.preventDefault(); setErr("");
    const row = { course_id: course.id, label, start_date: start || null, end_date: end || null, active };
    let batchId = batch?.id;
    if (batch) {
      const { error } = await supabase.from("batches").update(row).eq("id", batch.id);
      if (error) { setErr(error.message); return; }
    } else {
      const { data, error } = await supabase.from("batches").insert(row).select("id").single();
      if (error) { setErr(error.message); return; }
      batchId = (data as any).id;
    }
    if (fee !== "" && batchId) {
      const { data: existing } = await supabase.from("fee_plans").select("id").eq("batch_id", batchId).maybeSingle();
      const feeErr = existing
        ? (await supabase.from("fee_plans").update({ amount: Number(fee) }).eq("id", (existing as any).id)).error
        : (await supabase.from("fee_plans").insert({ batch_id: batchId, amount: Number(fee) })).error;
      if (feeErr) { setErr("Batch saved, but the fee could not be saved: " + feeErr.message); return; }
    }
    onSaved();
  }

  return (
    <Modal title={batch ? `Edit batch: ${batch.label}` : `New batch: ${course.name}`} onClose={onClose}>
      <form onSubmit={save}>
        <label>Batch label</label>
        <input required value={label} onChange={(e) => setLabel(e.target.value)} placeholder="e.g. August 2026" />
        <div className="form-row">
          <div>
            <label>Start date</label>
            <input type="date" value={start ?? ""} onChange={(e) => setStart(e.target.value)} />
          </div>
          <div>
            <label>End date</label>
            <input type="date" value={end ?? ""} onChange={(e) => setEnd(e.target.value)} />
          </div>
        </div>
        <label>Monthly tuition fee (Rs) — used for invoices</label>
        <input type="number" min="0" value={fee} onChange={(e) => setFee(e.target.value)} placeholder="e.g. 3000" />
        {batch && (
          <label className="inline-check">
            <input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} />
            Batch is active (inactive batches are hidden from new classes)
          </label>
        )}
        {err && <div className="form-error">{err}</div>}
        <button className="btn-gold">{batch ? "Save changes" : "Create batch"}</button>
      </form>
    </Modal>
  );
}
