import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { supabase } from "../../lib/supabase";
import { useAuth } from "../../auth/AuthContext";
import { Attendance, Enrollment, Grade, PersonDetails, Profile, fmtDate, fmtRoll } from "../../lib/types";
import { Card, Spinner, Empty, Badge, Modal, Avatar, statusTone } from "../../components/ui";
import BiodataForm, { DetailsDraft } from "../../components/BiodataForm";
import { NotesPanel } from "../../components/StaffNotes";
import { uploadPhoto } from "../../lib/photos";
import { openIdCard } from "../../lib/idcard";
import { scheduleUndo } from "../../lib/undo";

export default function PersonDetail() {
  const { id } = useParams();
  const { profile: me } = useAuth();
  const [person, setPerson] = useState<Profile | null>(null);
  const [details, setDetails] = useState<PersonDetails | null>(null);
  const [enrolments, setEnrolments] = useState<Enrollment[]>([]);
  const [att, setAtt] = useState<Attendance[]>([]);
  const [grades, setGrades] = useState<Grade[]>([]);
  const [loading, setLoading] = useState(true);
  const [editingBio, setEditingBio] = useState(false);

  async function load() {
    const [p, d, e, a, g] = await Promise.all([
      supabase.from("profiles").select("*").eq("id", id).maybeSingle(),
      supabase.from("person_details").select("*").eq("profile_id", id).maybeSingle(),
      supabase.from("enrollments").select("*, classes(name, batches(label, courses(name)))").eq("student_id", id),
      supabase.from("attendance").select("*, classes(name)").eq("student_id", id).order("on_date", { ascending: false }).limit(60),
      supabase.from("grades").select("*, homework(title, total_marks, classes(name))").eq("student_id", id).order("graded_at", { ascending: false }),
    ]);
    setPerson((p.data as Profile) ?? null);
    setDetails((d.data as PersonDetails) ?? null);
    setEnrolments((e.data as Enrollment[]) ?? []);
    setAtt((a.data as Attendance[]) ?? []);
    setGrades((g.data as Grade[]) ?? []);
    setLoading(false);
  }
  useEffect(() => { setLoading(true); load(); }, [id]);

  if (loading) return <Spinner />;
  if (!person) return <Empty text="Person not found." />;

  const isStudent = person.role === "student";
  const kind = isStudent ? "student" : "staff";
  const counts = { present: 0, absent: 0, late: 0, leave: 0 };
  att.forEach((r) => { counts[r.status]++; });
  const pct = att.length ? Math.round(((counts.present + counts.late) / att.length) * 100) : null;

  const courseNames = [...new Set(enrolments.map((e) => {
    const b = (e as any).classes?.batches;
    return b ? `${b.courses?.name ?? ""}${b.label ? ` · ${b.label}` : ""}` : "";
  }).filter(Boolean))].join(", ");

  function printCard() {
    openIdCard({
      name: person!.full_name,
      roll_no: person!.roll_no,
      roll_year: person!.roll_year,
      course: courseNames,
      dob: details?.date_of_birth ?? null,
      emergency: details?.emergency_phone || person!.phone || "",
      photo_path: details?.photo_path,
    });
  }

  const bio = (label: string, value?: string | null) => value
    ? <div className="acct-row"><span className="acct-k">{label}</span><span>{value}</span></div>
    : null;
  const yn = (v: boolean | null | undefined) => v == null ? "" : v ? "Yes" : "No";

  return (
    <div>
      <p style={{ marginBottom: 8 }}><Link to="/people" className="btn-plain btn-sm">← All people</Link></p>
      <div className="acct-head" style={{ marginBottom: 4 }}>
        <Avatar path={details?.photo_path} name={person.full_name} size={72} />
        <div>
          <h1 className="page-title" style={{ marginBottom: 4 }}>{person.full_name || person.email}</h1>
          <Badge tone="navy">{person.role}</Badge>
          {isStudent && person.roll_no != null && <>{" "}<Badge tone="gold">{fmtRoll(person.roll_no, person.roll_year)}</Badge></>}
          {!person.active && <>{" "}<Badge tone="red">disabled</Badge></>}
        </div>
      </div>
      <p className="page-sub">
        {person.email} {person.phone && `· ${person.phone}`} ·{" "}
        {person.consent_on_file ? "consent on file" : "consent missing"}
      </p>

      {isStudent && (
        <div className="grid-3">
          <div className="stat"><div className="n">{enrolments.length}</div><div className="l">Classes</div></div>
          <div className="stat"><div className="n">{pct === null ? "–" : pct + "%"}</div><div className="l">Attendance rate (last 60)</div></div>
          <div className="stat"><div className="n">{grades.length}</div><div className="l">Graded items</div></div>
        </div>
      )}

      <Card title="Biodata" action={
        <div className="row-actions">
          {isStudent && <button className="btn-plain btn-sm" onClick={printCard}>Print ID card</button>}
          <button className="btn-navy btn-sm" onClick={() => setEditingBio(true)}>Edit biodata</button>
        </div>
      }>
        {!details && <Empty text="No biodata recorded yet. Press Edit biodata to fill it in." />}
        {details && (
          <div className="grid-2" style={{ gap: "4px 22px" }}>
            {bio("Date of birth", details.date_of_birth ? fmtDate(details.date_of_birth) : "")}
            {bio(isStudent ? "B-Form / CNIC / passport" : "CNIC", details.id_number)}
            {bio("Nationality", details.nationality)}
            {bio("Marital status", details.marital_status)}
            {bio("Children", details.children_count == null ? "" : String(details.children_count))}
            {bio("Address", details.address)}
            {bio("City", details.city)}
            {bio("Languages", details.languages)}
            {bio("Blood group", details.blood_group)}
            {bio("Joined", details.joined_on ? fmtDate(details.joined_on) : "")}
            {isStudent && <>
              {bio("Emergency contact", details.emergency_name
                ? `${details.emergency_name}${details.emergency_relation ? ` (${details.emergency_relation})` : ""}${details.emergency_phone ? ` · ${details.emergency_phone}` : ""}` : "")}
              {bio("Pick-up persons", details.pickup_persons)}
              {bio("May travel alone", yn(details.may_travel_alone))}
              {bio("Allergies", details.allergies)}
              {bio("Medical conditions", details.medical_conditions)}
              {bio("Medication", details.medication)}
              {bio("Doctor / hospital", details.doctor_contact)}
              {bio("Learning needs", details.learning_needs)}
              {bio("First-aid consent", yn(details.first_aid_consent))}
              {bio("Qur'an level", details.quran_level)}
              {bio("Juz / para", details.quran_para)}
              {bio("Prior education", details.prior_education)}
              {bio("Prior Islamic courses", details.prior_islamic_courses)}
              {bio("Reason for joining", details.reason_for_joining)}
            </>}
            {!isStudent && <>
              {bio("Father's / husband's name", details.father_or_husband_name)}
              {bio("Subjects", details.subjects)}
              {bio("Qualifications", details.qualifications)}
              {bio("Experience", details.experience)}
              {bio("Hifz", details.hifz)}
              {bio("Ijazah / sanad", yn(details.ijazah))}
              {bio("Emergency contact", details.emergency_name)}
            </>}
          </div>
        )}
      </Card>

      {isStudent && (
        <>
          <Card title="Enrolled in">
            {enrolments.length === 0 && <Empty text="Not enrolled in any class." />}
            {enrolments.map((e) => {
              const c: any = (e as any).classes;
              return (
                <div className="tt-slot" key={e.id}>
                  <span className="tt-name"><b>{c?.name}</b> · {c?.batches?.courses?.name} · {c?.batches?.label}</span>
                </div>
              );
            })}
          </Card>

          <div className="grid-2">
            <Card title="Recent attendance">
              {att.length === 0 && <Empty text="No attendance yet." />}
              <div className="tbl-scroll">
                {att.length > 0 && (
                  <table className="tbl">
                    <tbody>
                      {att.slice(0, 15).map((r) => (
                        <tr key={r.id}>
                          <td>{fmtDate(r.on_date)}</td>
                          <td>{(r as any).classes?.name}</td>
                          <td><Badge tone={statusTone(r.status)}>{r.status}</Badge></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
            </Card>
            <Card title="Grades">
              {grades.length === 0 && <Empty text="No grades yet." />}
              <div className="tbl-scroll">
                {grades.length > 0 && (
                  <table className="tbl">
                    <tbody>
                      {grades.slice(0, 15).map((g) => {
                        const h: any = (g as any).homework;
                        return (
                          <tr key={g.id}>
                            <td><b>{h?.title}</b><div style={{ fontSize: 12, color: "var(--muted)" }}>{h?.classes?.name}</div></td>
                            <td><Badge tone="navy">{g.marks}{h?.total_marks ? ` / ${h.total_marks}` : ""}</Badge></td>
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
        </>
      )}

      <Card title="Documents">
        <DocumentsCard personId={person.id} uploadedBy={me!.id} />
      </Card>

      <div className="grid-2">
        <Card title="Staff notes">
          <NotesPanel profileId={person.id} />
        </Card>
        <Card title="Timeline">
          <Timeline person={person} />
        </Card>
      </div>

      {editingBio && me && (
        <EditBiodataModal person={person} details={details} kind={kind}
          onClose={() => setEditingBio(false)}
          onSaved={() => { setEditingBio(false); load(); }} />
      )}
    </div>
  );
}

interface DocRow { id: string; label: string; path: string; created_at: string }

// CNIC copies, certificates, medical reports, consent forms.
// Visible to admin + superadmin only (bucket and table are locked to them).
function DocumentsCard({ personId, uploadedBy }: { personId: string; uploadedBy: string }) {
  const [docs, setDocs] = useState<DocRow[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const [err, setErr] = useState("");

  async function load() {
    const { data } = await supabase.from("person_documents").select("*")
      .eq("profile_id", personId).order("created_at", { ascending: false });
    setDocs((data as DocRow[]) ?? []);
  }
  useEffect(() => { setDocs(null); load(); }, [personId]);

  async function uploadFiles(files: FileList | File[]) {
    setErr(""); setBusy(true);
    try {
      for (const file of Array.from(files)) {
        if (file.size > 10 * 1024 * 1024) throw new Error(`${file.name} is over 10 MB.`);
        const ext = (file.name.split(".").pop() || "bin").toLowerCase();
        const path = `${personId}/${Date.now()}-${Math.random().toString(36).slice(2, 7)}.${ext}`;
        const { error } = await supabase.storage.from("documents").upload(path, file);
        if (error) throw new Error(error.message);
        const { error: e2 } = await supabase.from("person_documents")
          .insert({ profile_id: personId, label: file.name, path, uploaded_by: uploadedBy });
        if (e2) throw new Error(e2.message);
      }
      load();
    } catch (ex: any) {
      setErr(ex.message);
    }
    setBusy(false);
  }

  async function open(d: DocRow) {
    const { data } = await supabase.storage.from("documents").createSignedUrl(d.path, 600);
    if (data?.signedUrl) window.open(data.signedUrl, "_blank");
  }

  function remove(d: DocRow) {
    setDocs((docs ?? []).filter((x) => x.id !== d.id));
    scheduleUndo(`Deleted document "${d.label}"`, async () => {
      await supabase.from("person_documents").delete().eq("id", d.id);
      await supabase.storage.from("documents").remove([d.path]);
    }, load);
  }

  return (
    <div>
      <div
        className={`dropzone ${dragOver ? "over" : ""}`}
        onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
        onDragLeave={() => setDragOver(false)}
        onDrop={(e) => { e.preventDefault(); setDragOver(false); if (e.dataTransfer.files.length) uploadFiles(e.dataTransfer.files); }}
      >
        {busy ? "Uploading…" : "Drag files here (CNIC copy, certificates, medical reports, consent forms), or"}
        {!busy && (
          <label className="btn-plain btn-sm" style={{ cursor: "pointer" }}>
            choose files
            <input type="file" multiple style={{ display: "none" }}
              onChange={(e) => { if (e.target.files?.length) uploadFiles(e.target.files); e.target.value = ""; }} />
          </label>
        )}
      </div>
      <p style={{ fontSize: 12, color: "var(--muted)", margin: "6px 0 12px" }}>
        Only the admin and super admin can see these. Up to 10 MB per file.
      </p>
      {err && <div className="form-error" style={{ marginBottom: 10 }}>{err}</div>}
      {docs === null ? <Spinner /> : docs.length === 0 ? <Empty text="No documents on file." /> : (
        <table className="tbl">
          <tbody>
            {docs.map((d) => (
              <tr key={d.id}>
                <td><b>{d.label}</b></td>
                <td style={{ color: "var(--muted)", fontSize: 13 }}>{fmtDate(d.created_at.slice(0, 10))}</td>
                <td>
                  <div className="row-actions">
                    <button className="btn-plain btn-sm" onClick={() => open(d)}>Open</button>
                    <button className="btn-danger btn-sm" onClick={() => remove(d)}>Delete</button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

interface TlEntry { date: string; text: string }

function Timeline({ person }: { person: Profile }) {
  const [entries, setEntries] = useState<TlEntry[] | null>(null);

  useEffect(() => {
    (async () => {
      const [inv, loans, subs, tix, enr] = await Promise.all([
        supabase.from("invoices").select("id, created_at, amount, month, year, kind, status").eq("student_id", person.id),
        supabase.from("book_loans").select("issued_at, returned_at, books(title)").eq("student_id", person.id),
        supabase.from("facility_subscriptions").select("started_on, ended_on, facilities(name)").eq("student_id", person.id),
        supabase.from("facility_tickets").select("on_date, status, facilities(name)").eq("student_id", person.id),
        supabase.from("enrollments").select("created_at, classes(name)").eq("student_id", person.id),
      ]);
      const out: TlEntry[] = [];
      const invIds = ((inv.data as any[]) ?? []).map((i) => i.id);
      let pays: any[] = [];
      if (invIds.length > 0) {
        const { data } = await supabase.from("payments").select("amount, received_at, invoice_id").in("invoice_id", invIds);
        pays = (data as any[]) ?? [];
      }
      if (person.created_at) out.push({ date: person.created_at.slice(0, 10), text: "Joined the portal" });
      ((enr.data as any[]) ?? []).forEach((e) => out.push({
        date: e.created_at.slice(0, 10), text: `Enrolled in ${e.classes?.name ?? "a class"}`,
      }));
      ((inv.data as any[]) ?? []).forEach((i) => out.push({
        date: i.created_at.slice(0, 10),
        text: `${i.kind === "extra" ? "Mid-month bill" : "Bill"} of Rs ${Number(i.amount).toLocaleString()} issued`,
      }));
      pays.forEach((p) => out.push({
        date: p.received_at.slice(0, 10), text: `Paid Rs ${Number(p.amount).toLocaleString()} in cash`,
      }));
      ((loans.data as any[]) ?? []).forEach((l) => {
        out.push({ date: l.issued_at.slice(0, 10), text: `Borrowed "${l.books?.title ?? "a book"}"` });
        if (l.returned_at) out.push({ date: l.returned_at.slice(0, 10), text: `Returned "${l.books?.title ?? "a book"}"` });
      });
      ((subs.data as any[]) ?? []).forEach((s) => {
        out.push({ date: s.started_on, text: `Subscribed to ${s.facilities?.name ?? "a facility"}` });
        if (s.ended_on) out.push({ date: s.ended_on, text: `Left ${s.facilities?.name ?? "a facility"}` });
      });
      ((tix.data as any[]) ?? []).forEach((t) => {
        if (t.status === "used") out.push({ date: t.on_date, text: `Attended a ${t.facilities?.name ?? "facility"} session` });
      });
      out.sort((a, b) => b.date.localeCompare(a.date));
      setEntries(out.slice(0, 40));
    })();
  }, [person.id]);

  if (!entries) return <Spinner />;
  if (entries.length === 0) return <Empty text="Nothing recorded yet." />;
  return (
    <div className="tl">
      {entries.map((e, i) => (
        <div className="tl-row" key={i}>
          <span className="tl-date">{fmtDate(e.date)}</span>
          <span className="tl-dot" />
          <span className="tl-text">{e.text}</span>
        </div>
      ))}
    </div>
  );
}

function EditBiodataModal({ person, details, kind, onClose, onSaved }: {
  person: Profile; details: PersonDetails | null; kind: "student" | "staff";
  onClose: () => void; onSaved: () => void;
}) {
  const [draft, setDraft] = useState<DetailsDraft>(() => {
    if (!details) return {};
    const { id, profile_id, invite_id, photo_path, ...rest } = details as any;
    return rest;
  });
  const [photoFile, setPhotoFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  async function save() {
    setErr(""); setBusy(true);
    try {
      let photo_path = details?.photo_path ?? null;
      if (photoFile) photo_path = await uploadPhoto(photoFile, person.id);
      const row: any = { ...draft, profile_id: person.id, photo_path, updated_at: new Date().toISOString() };
      const { error } = await supabase.from("person_details").upsert(row, { onConflict: "profile_id" });
      if (error) throw new Error(error.message);
      onSaved();
    } catch (ex: any) {
      setErr(ex.message);
    }
    setBusy(false);
  }

  return (
    <Modal title={`Biodata: ${person.full_name || person.email}`} onClose={onClose}>
      <label>Photo {details?.photo_path ? "(a photo is on file; choose a file to replace it)" : "(used on the profile and ID card)"}</label>
      <input type="file" accept="image/*" onChange={(e) => setPhotoFile(e.target.files?.[0] ?? null)} />
      {photoFile && (
        <img src={URL.createObjectURL(photoFile)} alt="preview"
          style={{ width: 110, height: 130, objectFit: "cover", borderRadius: 12, border: "2px solid var(--gold)", marginTop: 10 }} />
      )}
      <BiodataForm kind={kind} value={draft} onChange={(p) => setDraft({ ...draft, ...p })} />
      {err && <div className="form-error">{err}</div>}
      <button className="btn-gold" disabled={busy} onClick={save} style={{ marginTop: 18 }}>
        {busy ? "Saving…" : "Save biodata"}
      </button>
    </Modal>
  );
}
