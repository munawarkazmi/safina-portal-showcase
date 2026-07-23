import { FormEvent, useEffect, useState } from "react";
import { supabase } from "../lib/supabase";
import { useAuth } from "../auth/AuthContext";
import { StaffNote } from "../lib/types";
import { Empty, Modal, Spinner } from "./ui";
import { scheduleUndo } from "../lib/undo";

// Notes on a person. RLS does the privacy: each staff member sees only
// their own notes; the superadmin sees everyone's.
export function NotesPanel({ profileId }: { profileId: string }) {
  const { profile: me } = useAuth();
  const isSuper = me?.role === "superadmin";
  const [notes, setNotes] = useState<StaffNote[] | null>(null);
  const [text, setText] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);

  async function load() {
    const { data } = await supabase.from("staff_notes")
      .select("*, author:author_id(full_name, role)")
      .eq("profile_id", profileId).order("created_at", { ascending: false });
    setNotes((data as StaffNote[]) ?? []);
  }
  useEffect(() => { setNotes(null); load(); }, [profileId]);

  async function add(e: FormEvent) {
    e.preventDefault();
    if (!text.trim()) return;
    setErr(""); setBusy(true);
    const { error } = await supabase.from("staff_notes")
      .insert({ profile_id: profileId, author_id: me!.id, note: text.trim() });
    setBusy(false);
    if (error) { setErr(error.message); return; }
    setText("");
    load();
  }

  function remove(n: StaffNote) {
    setNotes((notes ?? []).filter((x) => x.id !== n.id));
    scheduleUndo("Deleted a note",
      async () => { await supabase.from("staff_notes").delete().eq("id", n.id); },
      load);
  }

  if (!notes) return <Spinner />;

  return (
    <div>
      <form onSubmit={add} style={{ marginBottom: 14 }}>
        <label>Add a note ({isSuper ? "you see everyone's notes" : "only you and the super admin will see it"})</label>
        <textarea rows={2} value={text} onChange={(e) => setText(e.target.value)}
          placeholder='e.g. "Struggles with tajweed, needs extra time"' />
        {err && <div className="form-error">{err}</div>}
        <button className="btn-navy btn-sm" disabled={busy || !text.trim()} style={{ marginTop: 8 }}>
          {busy ? "Saving…" : "Save note"}
        </button>
      </form>
      {notes.length === 0 && <Empty text="No notes yet." />}
      {notes.map((n) => (
        <div className="note-row" key={n.id}>
          <div className="note-meta">
            <b>{(n as any).author?.full_name ?? "Staff"}</b>
            <span> · {new Date(n.created_at).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })}</span>
            {(n.author_id === me?.id || isSuper) && (
              <button className="btn-plain btn-sm" style={{ marginInlineStart: "auto" }} onClick={() => remove(n)}>Delete</button>
            )}
          </div>
          <div className="note-text">{n.note}</div>
        </div>
      ))}
    </div>
  );
}

export function NotesModal({ profileId, personName, onClose }: {
  profileId: string; personName: string; onClose: () => void;
}) {
  return (
    <Modal title={`Notes: ${personName}`} onClose={onClose}>
      <NotesPanel profileId={profileId} />
    </Modal>
  );
}
