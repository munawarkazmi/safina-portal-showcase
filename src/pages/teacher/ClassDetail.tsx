import { FormEvent, useEffect, useState } from "react";
import { useParams, useSearchParams } from "react-router-dom";
import { supabase } from "../../lib/supabase";
import { useAuth } from "../../auth/AuthContext";
import { AttStatus, Enrollment, Grade, Homework, Klass, Submission, fmtDate, todayISO } from "../../lib/types";
import { Card, Spinner, Empty, Badge, Modal } from "../../components/ui";
import { NotesModal } from "../../components/StaffNotes";
import { downloadCSV } from "../../lib/csv";
import { scheduleUndo } from "../../lib/undo";

const TABS = ["students", "homework", "attendance"] as const;
type Tab = (typeof TABS)[number];
const ATT: AttStatus[] = ["present", "absent", "late", "leave"];

export default function ClassDetail() {
  const { id } = useParams();
  const [params, setParams] = useSearchParams();
  const tab = (params.get("tab") as Tab) || "students";
  const { profile } = useAuth();

  const [klass, setKlass] = useState<Klass | null>(null);
  const [students, setStudents] = useState<Enrollment[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    (async () => {
      const [c, e] = await Promise.all([
        supabase.from("classes").select("*, batches(label, courses(name))").eq("id", id).single(),
        supabase.from("enrollments").select("*, profiles(id, full_name, email, phone)").eq("class_id", id),
      ]);
      setKlass(c.data as Klass);
      setStudents(((e.data as Enrollment[]) ?? []).sort((a, b) =>
        ((a as any).profiles?.full_name ?? "").localeCompare((b as any).profiles?.full_name ?? "")));
      setLoading(false);
    })();
  }, [id]);

  if (loading || !klass) return <Spinner />;

  return (
    <div>
      <h1 className="page-title">{klass.name}</h1>
      <p className="page-sub">{(klass as any).batches?.courses?.name} · {(klass as any).batches?.label} · {students.length} students</p>
      <div className="row-actions" style={{ marginBottom: 20 }}>
        {TABS.map((t) => (
          <button key={t}
            className={tab === t ? "btn-navy btn-sm" : "btn-plain btn-sm"}
            onClick={() => setParams({ tab: t })}>
            {t[0].toUpperCase() + t.slice(1)}
          </button>
        ))}
      </div>
      {tab === "students" && <StudentsTab students={students} />}
      {tab === "homework" && <HomeworkTab classId={id!} teacherId={profile!.id} students={students} />}
      {tab === "attendance" && <AttendanceTab classId={id!} teacherId={profile!.id} students={students} />}
    </div>
  );
}

function StudentsTab({ students }: { students: Enrollment[] }) {
  const [notesFor, setNotesFor] = useState<{ id: string; name: string } | null>(null);
  return (
    <Card title="Enrolled students">
      {students.length === 0 && <Empty text="No students enrolled yet. The office adds students to classes." />}
      <div className="tbl-scroll">
        {students.length > 0 && (
          <table className="tbl">
            <thead><tr><th>Name</th><th>Email</th><th>Phone</th><th /></tr></thead>
            <tbody>
              {students.map((s) => {
                const p: any = (s as any).profiles;
                return (
                  <tr key={s.id}>
                    <td><b>{p?.full_name}</b></td>
                    <td>{p?.email}</td>
                    <td>{p?.phone}</td>
                    <td>
                      <button className="btn-plain btn-sm" onClick={() => setNotesFor({ id: p?.id, name: p?.full_name ?? "" })}>
                        My notes
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
      {notesFor && <NotesModal profileId={notesFor.id} personName={notesFor.name} onClose={() => setNotesFor(null)} />}
    </Card>
  );
}

/* ---------------- homework + grading ---------------- */
function HomeworkTab({ classId, teacherId, students }: { classId: string; teacherId: string; students: Enrollment[] }) {
  const [hw, setHw] = useState<Homework[] | null>(null);
  const [creating, setCreating] = useState(false);
  const [showArchived, setShowArchived] = useState(false);
  const [editing, setEditing] = useState<Homework | null>(null);
  const [grading, setGrading] = useState<Homework | null>(null);
  const [title, setTitle] = useState("");
  const [details, setDetails] = useState("");
  const [due, setDue] = useState("");
  const [allowSub, setAllowSub] = useState(false);
  const [totalMarks, setTotalMarks] = useState("");
  const [err, setErr] = useState("");

  async function load() {
    const { data } = await supabase.from("homework").select("*").eq("class_id", classId).order("created_at", { ascending: false });
    setHw((data as Homework[]) ?? []);
  }
  useEffect(() => { load(); }, [classId]);

  function openEdit(h: Homework) {
    setEditing(h); setTitle(h.title); setDetails(h.details);
    setDue(h.due_date ?? ""); setAllowSub(h.allow_submissions);
    setTotalMarks(h.total_marks == null ? "" : String(h.total_marks)); setErr("");
  }

  function closeModal() {
    setCreating(false); setEditing(null);
    setTitle(""); setDetails(""); setDue(""); setAllowSub(false); setTotalMarks(""); setErr("");
  }

  async function save(e: FormEvent) {
    e.preventDefault();
    setErr("");
    const row = {
      title, details, due_date: due || null, allow_submissions: allowSub,
      total_marks: totalMarks ? Number(totalMarks) : null,
    };
    const { error } = editing
      ? await supabase.from("homework").update(row).eq("id", editing.id)
      : await supabase.from("homework").insert({ ...row, class_id: classId, teacher_id: teacherId });
    if (error) { setErr(error.message); return; }
    closeModal();
    load();
  }

  async function exportGrades() {
    const ids = (hw ?? []).map((h) => h.id);
    if (ids.length === 0) return;
    const { data } = await supabase.from("grades").select("*, homework(title, total_marks), profiles:student_id(full_name)").in("homework_id", ids);
    const rows: (string | number)[][] = [["Student", "Assignment", "Marks", "Out of", "Remarks"]];
    ((data as any[]) ?? []).forEach((g) => {
      rows.push([g.profiles?.full_name ?? "", g.homework?.title ?? "", g.marks, g.homework?.total_marks ?? "", g.remarks]);
    });
    downloadCSV("grades.csv", rows);
  }

  // Archived, not deleted: submissions and grades stay safe forever.
  function remove(h: Homework) {
    setHw((hw ?? []).map((x) => x.id === h.id ? { ...x, archived: true } : x));
    scheduleUndo(`Archived "${h.title}" (its grades are kept)`,
      async () => { await supabase.from("homework").update({ archived: true }).eq("id", h.id); },
      load);
  }

  async function restore(h: Homework) {
    await supabase.from("homework").update({ archived: false }).eq("id", h.id);
    load();
  }

  if (!hw) return <Spinner />;
  const live = hw.filter((h) => !h.archived);
  const archived = hw.filter((h) => h.archived);

  return (
    <>
      <Card title="Homework" action={
        <div className="row-actions">
          {archived.length > 0 && (
            <button className="btn-plain btn-sm" onClick={() => setShowArchived(!showArchived)}>
              {showArchived ? "Hide archived" : `Archived (${archived.length})`}
            </button>
          )}
          <button className="btn-plain btn-sm" onClick={exportGrades}>Export grades CSV</button>
          <button className="btn-navy btn-sm" onClick={() => setCreating(true)}>Post homework</button>
        </div>
      }>
        {live.length === 0 && <Empty text="No homework posted for this class yet." />}
        <div className="tbl-scroll">
          {live.length > 0 && (
            <table className="tbl">
              <thead><tr><th>Assignment</th><th>Due</th><th>Submissions</th><th>Marks</th><th /></tr></thead>
              <tbody>
                {live.map((h) => (
                  <tr key={h.id}>
                    <td><b>{h.title}</b>{h.details && <div style={{ fontSize: 13, color: "var(--muted)" }}>{h.details}</div>}</td>
                    <td>{h.due_date ? fmtDate(h.due_date) : "-"}</td>
                    <td>{h.allow_submissions ? <Badge tone="green">online allowed</Badge> : <Badge tone="grey">on paper</Badge>}</td>
                    <td>{h.total_marks ? `out of ${h.total_marks}` : "-"}</td>
                    <td>
                      <div className="row-actions">
                        <button className="btn-plain btn-sm" onClick={() => setGrading(h)}>Grade</button>
                        <button className="btn-plain btn-sm" onClick={() => openEdit(h)}>Edit</button>
                        <button className="btn-danger btn-sm" onClick={() => remove(h)}>Archive</button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
        {showArchived && archived.length > 0 && (
          <>
            <h3 style={{ fontSize: 14, color: "var(--gold-deep)", margin: "18px 0 6px", textTransform: "uppercase", letterSpacing: ".1em" }}>Archived</h3>
            <div className="tbl-scroll">
              <table className="tbl">
                <tbody>
                  {archived.map((h) => (
                    <tr key={h.id}>
                      <td><b>{h.title}</b></td>
                      <td>{h.due_date ? fmtDate(h.due_date) : "-"}</td>
                      <td>
                        <div className="row-actions">
                          <button className="btn-plain btn-sm" onClick={() => setGrading(h)}>Grades</button>
                          <button className="btn-plain btn-sm" onClick={() => restore(h)}>Restore</button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </Card>
      {(creating || editing) && (
        <Modal title={editing ? `Edit: ${editing.title}` : "Post homework"} onClose={closeModal}>
          <form onSubmit={save}>
            <label>Title</label>
            <input required value={title} onChange={(e) => setTitle(e.target.value)} />
            <label>Details (optional)</label>
            <textarea rows={3} value={details} onChange={(e) => setDetails(e.target.value)} />
            <div className="form-row">
              <div>
                <label>Due date (optional)</label>
                <input type="date" value={due} onChange={(e) => setDue(e.target.value)} />
              </div>
              <div>
                <label>Total marks (optional)</label>
                <input type="number" min="1" value={totalMarks} onChange={(e) => setTotalMarks(e.target.value)} />
              </div>
            </div>
            <label className="inline-check">
              <input type="checkbox" checked={allowSub} onChange={(e) => setAllowSub(e.target.checked)} />
              Allow online submissions
            </label>
            {err && <div className="form-error">{err}</div>}
            <button className="btn-gold">{editing ? "Save changes" : "Post to class"}</button>
          </form>
        </Modal>
      )}
      {grading && <GradeModal hw={grading} students={students} onClose={() => setGrading(null)} />}
    </>
  );
}

function GradeModal({ hw, students, onClose }: { hw: Homework; students: Enrollment[]; onClose: () => void }) {
  const { profile } = useAuth();
  const [grades, setGrades] = useState<Record<string, { marks: string; remarks: string }>>({});
  const [subs, setSubs] = useState<Record<string, Submission>>({});
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    (async () => {
      const [g, s] = await Promise.all([
        supabase.from("grades").select("*").eq("homework_id", hw.id),
        supabase.from("submissions").select("*").eq("homework_id", hw.id),
      ]);
      const gm: Record<string, { marks: string; remarks: string }> = {};
      ((g.data as Grade[]) ?? []).forEach((r) => { gm[r.student_id] = { marks: String(r.marks), remarks: r.remarks }; });
      setGrades(gm);
      const sm: Record<string, Submission> = {};
      ((s.data as Submission[]) ?? []).forEach((r) => { sm[r.student_id] = r; });
      setSubs(sm);
      setLoading(false);
    })();
  }, [hw.id]);

  async function openFile(path: string) {
    const { data } = await supabase.storage.from("submissions").createSignedUrl(path, 600);
    if (data?.signedUrl) window.open(data.signedUrl, "_blank");
  }

  async function saveAll() {
    setErr(""); setBusy(true); setSaved(false);
    const entries = Object.entries(grades).filter(([, v]) => v.marks.trim() !== "");
    const bad = entries.find(([, v]) => isNaN(Number(v.marks)) || Number(v.marks) < 0
      || (hw.total_marks != null && Number(v.marks) > hw.total_marks));
    if (bad) {
      setBusy(false);
      setErr(hw.total_marks != null
        ? `Marks must be a number between 0 and ${hw.total_marks}.`
        : "Marks must be a number of 0 or more.");
      return;
    }
    const rows = entries.map(([student_id, v]) => ({
      homework_id: hw.id, student_id, marks: Number(v.marks), remarks: v.remarks, graded_by: profile!.id,
    }));
    const { error } = await supabase.from("grades").upsert(rows, { onConflict: "homework_id,student_id" });
    setBusy(false);
    if (error) { setErr(error.message); return; }
    setSaved(true);
  }

  return (
    <Modal title={`Grade: ${hw.title}${hw.total_marks ? ` (out of ${hw.total_marks})` : ""}`} onClose={onClose}>
      {loading ? <Spinner /> : (
        <>
          {students.length === 0 && <Empty text="No students enrolled." />}
          <div className="tbl-scroll">
            <table className="tbl">
              <thead><tr><th>Student</th><th style={{ width: 90 }}>Marks</th><th>Remarks</th><th /></tr></thead>
              <tbody>
                {students.map((s) => {
                  const p: any = (s as any).profiles;
                  const sub = subs[p?.id];
                  const g = grades[p?.id] ?? { marks: "", remarks: "" };
                  return (
                    <tr key={s.id}>
                      <td><b>{p?.full_name}</b></td>
                      <td><input value={g.marks} inputMode="decimal"
                        onChange={(e) => setGrades({ ...grades, [p.id]: { ...g, marks: e.target.value } })} /></td>
                      <td><input value={g.remarks}
                        onChange={(e) => setGrades({ ...grades, [p.id]: { ...g, remarks: e.target.value } })} /></td>
                      <td>{sub && (sub.file_path
                        ? <button type="button" className="btn-plain btn-sm" onClick={() => openFile(sub.file_path)}>File</button>
                        : <Badge tone="green">note</Badge>)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {err && <div className="form-error">{err}</div>}
          {saved && <Badge tone="green">Saved</Badge>}
          <button className="btn-gold" disabled={busy} onClick={saveAll}>{busy ? "Saving…" : "Save grades"}</button>
        </>
      )}
    </Modal>
  );
}

/* ---------------- attendance ---------------- */
function AttendanceTab({ classId, teacherId, students }: { classId: string; teacherId: string; students: Enrollment[] }) {
  const [date, setDate] = useState(todayISO());
  const [marks, setMarks] = useState<Record<string, AttStatus>>({});
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const [err, setErr] = useState("");

  useEffect(() => {
    (async () => {
      setLoading(true); setSaved(false);
      const { data } = await supabase.from("attendance").select("*").eq("class_id", classId).eq("on_date", date);
      const m: Record<string, AttStatus> = {};
      (data ?? []).forEach((r: any) => { m[r.student_id] = r.status; });
      setMarks(m);
      setLoading(false);
    })();
  }, [classId, date]);

  function setAll(status: AttStatus) {
    const m: Record<string, AttStatus> = {};
    students.forEach((s) => { m[(s as any).profiles?.id] = status; });
    setMarks(m);
  }

  async function exportAttendance() {
    const { data } = await supabase
      .from("attendance")
      .select("on_date, status, profiles:student_id(full_name)")
      .eq("class_id", classId)
      .order("on_date");
    const rows: (string | number)[][] = [["Date", "Student", "Status"]];
    ((data as any[]) ?? []).forEach((r) => rows.push([r.on_date, r.profiles?.full_name ?? "", r.status]));
    downloadCSV("attendance.csv", rows);
  }

  async function save() {
    setErr(""); setBusy(true); setSaved(false);
    const rows = Object.entries(marks).map(([student_id, status]) => ({
      class_id: classId, student_id, on_date: date, status, marked_by: teacherId,
    }));
    const { error } = await supabase.from("attendance").upsert(rows, { onConflict: "class_id,student_id,on_date" });
    setBusy(false);
    if (error) { setErr(error.message); return; }
    setSaved(true);
  }

  return (
    <Card title="Mark attendance" action={
      <div className="row-actions">
        <input type="date" value={date} onChange={(e) => setDate(e.target.value)} style={{ width: "auto" }} />
        <button className="btn-plain btn-sm" onClick={() => setAll("present")}>All present</button>
        <button className="btn-plain btn-sm" onClick={exportAttendance}>Export CSV</button>
      </div>
    }>
      {loading ? <Spinner /> : (
        <>
          {students.length === 0 && <Empty text="No students enrolled." />}
          <div className="tbl-scroll">
            {students.length > 0 && (
              <table className="tbl">
                <thead><tr><th>Student</th><th>Status</th></tr></thead>
                <tbody>
                  {students.map((s) => {
                    const p: any = (s as any).profiles;
                    const cur = marks[p?.id];
                    return (
                      <tr key={s.id}>
                        <td><b>{p?.full_name}</b></td>
                        <td>
                          <div className="att-btns">
                            {ATT.map((a) => (
                              <button key={a} type="button"
                                className={`att-btn ${cur === a ? `sel-${a}` : ""}`}
                                onClick={() => { setMarks({ ...marks, [p.id]: a }); setSaved(false); }}>
                                {a}
                              </button>
                            ))}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </div>
          {err && <div className="form-error">{err}</div>}
          {saved && <Badge tone="green">Attendance saved</Badge>}
          {students.length > 0 && (
            <button className="btn-gold" style={{ marginTop: 14 }} disabled={busy || Object.keys(marks).length === 0} onClick={save}>
              {busy ? "Saving…" : "Save attendance"}
            </button>
          )}
        </>
      )}
    </Card>
  );
}
