import { useEffect, useState } from "react";
import { supabase } from "../../lib/supabase";
import { useAuth } from "../../auth/AuthContext";
import { Homework, Submission, fmtDate, todayISO } from "../../lib/types";
import { Card, Spinner, Empty, Badge, Modal } from "../../components/ui";

export default function StudentHomework() {
  const { profile } = useAuth();
  const [hw, setHw] = useState<Homework[] | null>(null);
  const [subs, setSubs] = useState<Record<string, Submission>>({});
  const [open, setOpen] = useState<Homework | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  async function load() {
    if (!profile) return;
    const { data: enr } = await supabase.from("enrollments").select("class_id").eq("student_id", profile.id);
    const ids = (enr ?? []).map((r: any) => r.class_id);
    if (ids.length === 0) { setHw([]); return; }
    const { data } = await supabase.from("homework").select("*, classes(name)").in("class_id", ids).eq("archived", false).order("created_at", { ascending: false });
    setHw((data as Homework[]) ?? []);
    const { data: s } = await supabase.from("submissions").select("*").eq("student_id", profile.id);
    const map: Record<string, Submission> = {};
    (s ?? []).forEach((r: any) => { map[r.homework_id] = r; });
    setSubs(map);
  }
  useEffect(() => { load(); }, [profile]);

  async function submit() {
    if (!open || !profile) return;
    setErr(""); setBusy(true);
    try {
      if (file && file.size > 10 * 1024 * 1024) {
        throw new Error("The file is larger than 10 MB. Please compress it or upload a smaller file.");
      }
      let path = "";
      if (file) {
        path = `${profile.id}/${open.id}/${Date.now()}-${file.name}`;
        const { error: upErr } = await supabase.storage.from("submissions").upload(path, file);
        if (upErr) throw upErr;
      }
      const { error } = await supabase.from("submissions").upsert(
        { homework_id: open.id, student_id: profile.id, file_path: path, note },
        { onConflict: "homework_id,student_id" }
      );
      if (error) throw error;
      setOpen(null); setFile(null); setNote("");
      load();
    } catch (e: any) {
      setErr(e.message ?? "Upload failed.");
    } finally {
      setBusy(false);
    }
  }

  if (!hw) return <Spinner />;
  const today = todayISO();

  return (
    <div>
      <h1 className="page-title">Homework</h1>
      <p className="page-sub">Assignments from your classes. Submit online only where your teacher has allowed it.</p>
      <Card>
        {hw.length === 0 && <Empty text="No homework has been posted yet." />}
        <div className="tbl-scroll">
          {hw.length > 0 && (
            <table className="tbl">
              <thead><tr><th>Assignment</th><th>Class</th><th>Due</th><th>Status</th><th /></tr></thead>
              <tbody>
                {hw.map((h) => {
                  const sub = subs[h.id];
                  const overdue = h.due_date && h.due_date < today && !sub;
                  return (
                    <tr key={h.id}>
                      <td><b>{h.title}</b>{h.details && <div style={{ fontSize: 13, color: "var(--muted)" }}>{h.details}</div>}</td>
                      <td>{(h as any).classes?.name}</td>
                      <td>{h.due_date ? fmtDate(h.due_date) : "-"}</td>
                      <td>
                        {sub ? <Badge tone="green">submitted</Badge>
                          : overdue ? <Badge tone="red">overdue</Badge>
                          : <Badge tone="grey">pending</Badge>}
                      </td>
                      <td>
                        {h.allow_submissions && (
                          <button className="btn-navy btn-sm" onClick={() => { setOpen(h); setNote(subs[h.id]?.note ?? ""); }}>
                            {sub ? "Resubmit" : "Submit"}
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      </Card>
      {open && (
        <Modal title={`Submit: ${open.title}`} onClose={() => setOpen(null)}>
          <label>File (optional)</label>
          <input type="file" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
          <label>Note to your teacher (optional)</label>
          <textarea rows={3} value={note} onChange={(e) => setNote(e.target.value)} />
          {err && <div className="form-error">{err}</div>}
          <button className="btn-gold" disabled={busy} onClick={submit}>{busy ? "Uploading…" : "Submit homework"}</button>
        </Modal>
      )}
    </div>
  );
}
