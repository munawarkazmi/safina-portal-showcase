import { FormEvent, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { supabase } from "../../lib/supabase";
import { useAuth } from "../../auth/AuthContext";
import { Invite, Klass, Profile, Role, fmtRoll } from "../../lib/types";
import { Card, Spinner, Empty, Badge, Modal, Avatar } from "../../components/ui";
import BiodataForm, { DetailsDraft } from "../../components/BiodataForm";
import { uploadPhoto } from "../../lib/photos";
import { scheduleUndo } from "../../lib/undo";

export default function People() {
  const { profile } = useAuth();
  const isSuper = profile?.role === "superadmin";
  const [people, setPeople] = useState<Profile[] | null>(null);
  const [invites, setInvites] = useState<Invite[]>([]);
  const [classes, setClasses] = useState<Klass[]>([]);
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<Profile | null>(null);
  const [editingInvite, setEditingInvite] = useState<Invite | null>(null);
  const [payFor, setPayFor] = useState<Profile | null>(null);
  const [filter, setFilter] = useState("");
  const [roleFilter, setRoleFilter] = useState("");
  const [photos, setPhotos] = useState<Record<string, string>>({});
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [bulkClass, setBulkClass] = useState("");
  const [bulkMsg, setBulkMsg] = useState("");

  async function load() {
    const [p, i, c, d] = await Promise.all([
      supabase.from("profiles").select("*").order("full_name"),
      supabase.from("invites").select("*").eq("claimed", false).order("created_at", { ascending: false }),
      supabase.from("classes").select("*, batches(label)").eq("active", true),
      supabase.from("person_details").select("profile_id, photo_path").not("photo_path", "is", null),
    ]);
    setPeople((p.data as Profile[]) ?? []);
    setInvites((i.data as Invite[]) ?? []);
    setClasses((c.data as Klass[]) ?? []);
    const pm: Record<string, string> = {};
    ((d.data as any[]) ?? []).forEach((r) => { if (r.profile_id) pm[r.profile_id] = r.photo_path; });
    setPhotos(pm);
  }
  useEffect(() => { load(); }, []);

  function removeInvite(i: Invite) {
    setInvites(invites.filter((x) => x.id !== i.id));
    scheduleUndo(`Removed the invitation for ${i.full_name || i.email}`,
      async () => { await supabase.from("invites").delete().eq("id", i.id); },
      load);
  }

  if (!people) return <Spinner />;

  const roles: Role[] = isSuper
    ? ["student", "teacher", "librarian", "facility_staff", "admin", "accounts", "superadmin"]
    : ["student", "teacher", "librarian", "facility_staff", "accounts"];

  function toggleSelect(id: string) {
    const next = new Set(selected);
    if (next.has(id)) next.delete(id); else next.add(id);
    setSelected(next);
  }

  async function bulkAssignClass() {
    if (!bulkClass || selected.size === 0) return;
    setBulkMsg("");
    const rows = [...selected].map((student_id) => ({ class_id: bulkClass, student_id }));
    const { error } = await supabase.from("enrollments")
      .upsert(rows, { onConflict: "class_id,student_id", ignoreDuplicates: true });
    if (error) { setBulkMsg(error.message); return; }
    setBulkMsg(`${selected.size} student${selected.size === 1 ? "" : "s"} enrolled.`);
    setSelected(new Set());
    load();
  }

  async function bulkConsent() {
    setBulkMsg("");
    const { error } = await supabase.from("profiles").update({ consent_on_file: true }).in("id", [...selected]);
    if (error) { setBulkMsg(error.message); return; }
    setBulkMsg("Consent marked on file.");
    setSelected(new Set());
    load();
  }

  async function bulkDisable() {
    if (!window.confirm(`Block sign-in for ${selected.size} account${selected.size === 1 ? "" : "s"}? You can re-enable them one by one with Edit.`)) return;
    setBulkMsg("");
    const { error } = await supabase.from("profiles").update({ active: false }).in("id", [...selected]);
    if (error) { setBulkMsg(error.message); return; }
    setBulkMsg("Accounts disabled.");
    setSelected(new Set());
    load();
  }

  const q = filter.trim().toLowerCase();
  const shown = people.filter((p) => {
    if (roleFilter && p.role !== roleFilter) return false;
    if (!q) return true;
    return p.full_name.toLowerCase().includes(q)
      || p.email.toLowerCase().includes(q)
      || p.role.toLowerCase().startsWith(q)
      || fmtRoll(p.roll_no, p.roll_year).toLowerCase().includes(q);
  });

  return (
    <div>
      <h1 className="page-title">People</h1>
      <p className="page-sub">Add students and staff. They sign in with the email you register here, and the system recognises them automatically.</p>

      <Card title="Waiting to sign in" action={<button className="btn-navy btn-sm" onClick={() => setAdding(true)}>Add a person</button>}>
        {invites.length === 0 && <Empty text="No pending invitations. Add a person and share the portal address with them." />}
        <div className="tbl-scroll">
          {invites.length > 0 && (
            <table className="tbl">
              <thead><tr><th>Name</th><th>Email</th><th>Role</th><th>Consent</th><th /></tr></thead>
              <tbody>
                {invites.map((i) => (
                  <tr key={i.id}>
                    <td><b>{i.full_name}</b>{i.previous_profile_id && <div style={{ fontSize: 12, color: "var(--muted)" }}>returning</div>}</td>
                    <td>{i.email}</td>
                    <td><Badge tone="navy">{i.role}</Badge></td>
                    <td>{i.consent_on_file ? <Badge tone="green">on file</Badge> : <Badge tone="grey">missing</Badge>}</td>
                    <td>
                      <div className="row-actions">
                        <button className="btn-plain btn-sm" onClick={() => setEditingInvite(i)}>Edit</button>
                        <button className="btn-danger btn-sm" onClick={() => removeInvite(i)}>Remove</button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </Card>

      <Card title="Registered people" action={
        <div className="row-actions">
          <select value={roleFilter} onChange={(e) => setRoleFilter(e.target.value)} style={{ width: "auto" }}>
            <option value="">All roles</option>
            <option value="student">Students</option>
            <option value="teacher">Teachers</option>
            <option value="librarian">Librarians</option>
            <option value="facility_staff">Facility staff</option>
            <option value="accounts">Accounts</option>
            <option value="admin">Admins</option>
            <option value="superadmin">Super admins</option>
            <option value="pending">Pending</option>
          </select>
          <input placeholder="Search name, email, role, roll no…" value={filter} onChange={(e) => setFilter(e.target.value)} style={{ width: 220 }} />
        </div>
      }>
        {selected.size > 0 && (
          <div className="bulk-bar">
            <b>{selected.size} selected</b>
            <select value={bulkClass} onChange={(e) => setBulkClass(e.target.value)} style={{ width: "auto" }}>
              <option value="">Choose a class…</option>
              {classes.map((c) => <option key={c.id} value={c.id}>{c.name} · {(c as any).batches?.label}</option>)}
            </select>
            <button className="btn-navy btn-sm" disabled={!bulkClass} onClick={bulkAssignClass}>Enrol in class</button>
            <button className="btn-plain btn-sm" onClick={bulkConsent}>Mark consent on file</button>
            <button className="btn-danger btn-sm" onClick={bulkDisable}>Disable accounts</button>
            <button className="btn-plain btn-sm" onClick={() => setSelected(new Set())}>Clear</button>
          </div>
        )}
        {bulkMsg && <p style={{ fontSize: 13.5, fontWeight: 700, color: "#22754a", marginBottom: 10 }}>{bulkMsg}</p>}
        {shown.length === 0 && <Empty text="No one found." />}
        <div className="tbl-scroll">
          {shown.length > 0 && (
            <table className="tbl">
              <thead><tr><th style={{ width: 30 }}>
                <input type="checkbox" title="Select all students shown"
                  checked={shown.filter((p) => p.role === "student").length > 0
                    && shown.filter((p) => p.role === "student").every((p) => selected.has(p.id))}
                  onChange={(e) => {
                    const students = shown.filter((p) => p.role === "student").map((p) => p.id);
                    setSelected(e.target.checked ? new Set([...selected, ...students]) : new Set([...selected].filter((id) => !students.includes(id))));
                  }} />
              </th><th>Name</th><th>Email</th><th>Role</th><th>Consent</th><th>Status</th><th /></tr></thead>
              <tbody>
                {shown.map((p) => (
                  <tr key={p.id}>
                    <td>
                      {p.role === "student" && (
                        <input type="checkbox" checked={selected.has(p.id)} onChange={() => toggleSelect(p.id)} />
                      )}
                    </td>
                    <td>
                      <div className="cell-person">
                        <Avatar name={p.full_name} size={34} path={photos[p.id]} />
                        <div>
                          <Link to={`/people/${p.id}`} style={{ fontWeight: 700, textDecoration: "underline", textDecorationColor: "var(--gold)" }}>{p.full_name || "(no name)"}</Link>
                          {p.role === "student" && p.roll_no != null && (
                            <div style={{ fontSize: 12, color: "var(--muted)" }}>{fmtRoll(p.roll_no, p.roll_year)}</div>
                          )}
                        </div>
                      </div>
                    </td>
                    <td>{p.email}</td>
                    <td><Badge tone="navy">{p.role}</Badge></td>
                    <td>{p.consent_on_file ? <Badge tone="green">on file</Badge> : <Badge tone="grey">missing</Badge>}</td>
                    <td>{p.active ? <Badge tone="green">active</Badge> : <Badge tone="red">disabled</Badge>}</td>
                    <td>
                      <div className="row-actions">
                        <button className="btn-plain btn-sm" onClick={() => setEditing(p)}>Edit</button>
                        {isSuper && p.role !== "student" && p.role !== "pending" && (
                          <button className="btn-plain btn-sm" onClick={() => setPayFor(p)}>Pay</button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </Card>

      {adding && (
        <AddPersonWizard roles={roles} classes={classes} people={people} createdBy={profile!.id}
          onClose={() => setAdding(false)}
          onSaved={() => { setAdding(false); load(); }} />
      )}
      {editingInvite && (
        <InviteModal
          title="Edit invitation" roles={roles} classes={classes} invite={editingInvite}
          onClose={() => setEditingInvite(null)}
          onSaved={() => { setEditingInvite(null); load(); }}
          createdBy={profile!.id}
        />
      )}
      {editing && (
        <EditPersonModal
          person={editing} roles={roles} me={profile!}
          onClose={() => setEditing(null)}
          onSaved={() => { setEditing(null); load(); }}
        />
      )}
      {payFor && <PayModal person={payFor} onClose={() => setPayFor(null)} />}
    </div>
  );
}

// ------------------------------------------------------------------
// Add a person: 3 short steps (basics -> biodata -> photo).
// Steps 2 and 3 can be skipped and filled in later from the profile.
// ------------------------------------------------------------------
function AddPersonWizard({ roles, classes, people, createdBy, onClose, onSaved }: {
  roles: Role[]; classes: Klass[]; people: Profile[]; createdBy: string;
  onClose: () => void; onSaved: () => void;
}) {
  const [step, setStep] = useState(1);
  const [inviteId, setInviteId] = useState<string | null>(null);
  const [email, setEmail] = useState("");
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [role, setRole] = useState<Role>("student");
  const [classId, setClassId] = useState("");
  const [consent, setConsent] = useState(false);
  const [returning, setReturning] = useState(false);
  const [previousId, setPreviousId] = useState("");
  const [draft, setDraft] = useState<DetailsDraft>({});
  const [photoFile, setPhotoFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const kind = role === "student" ? "student" : "staff";
  const prevChoices = people.filter((p) => p.role === "student");

  async function saveBasics(e: FormEvent) {
    e.preventDefault(); setErr(""); setBusy(true);
    // an invite for an email that already has an account would silently
    // rewrite that person's role on their next sign-in
    const existing = people.find((p) => p.email.toLowerCase() === email.trim().toLowerCase());
    if (existing) {
      setBusy(false);
      setErr(`${existing.full_name || existing.email} is already registered with this email. Edit their existing account instead, or use "returning student" with a NEW email.`);
      return;
    }
    const row = {
      email: email.trim().toLowerCase(), full_name: name, phone, role,
      class_id: role === "student" && classId ? classId : null,
      consent_on_file: consent,
      previous_profile_id: returning && previousId ? previousId : null,
      created_by: createdBy,
    };
    const { data, error } = await supabase.from("invites").insert(row).select("id").single();
    setBusy(false);
    if (error) { setErr(error.message); return; }
    setInviteId((data as any).id);
    setStep(2);
  }

  async function saveBiodata(skip: boolean) {
    setErr("");
    if (!skip) {
      setBusy(true);
      const { error } = await supabase.from("person_details").upsert(
        { ...draft, invite_id: inviteId }, { onConflict: "invite_id" });
      setBusy(false);
      if (error) { setErr(error.message); return; }
    }
    setStep(3);
  }

  async function savePhoto(skip: boolean) {
    setErr("");
    if (!skip && photoFile) {
      setBusy(true);
      try {
        const path = await uploadPhoto(photoFile, `invite-${inviteId}`);
        const { error } = await supabase.from("person_details").upsert(
          { invite_id: inviteId, photo_path: path }, { onConflict: "invite_id" });
        if (error) throw new Error(error.message);
      } catch (ex: any) {
        setBusy(false); setErr(ex.message); return;
      }
      setBusy(false);
    }
    onSaved();
  }

  return (
    <Modal title="Add a person" onClose={inviteId ? onSaved : onClose}>
      <div className="wiz-steps">
        {["Basics", "Biodata", "Photo"].map((s, i) => (
          <span key={s} className={`wiz-step ${step === i + 1 ? "on" : step > i + 1 ? "done" : ""}`}>{i + 1}. {s}</span>
        ))}
      </div>

      {step === 1 && (
        <form onSubmit={saveBasics}>
          <label>Full name</label>
          <input required value={name} onChange={(e) => setName(e.target.value)} />
          <label>Email (they will sign in with this)</label>
          <input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
          <div className="form-row">
            <div>
              <label>Phone</label>
              <input value={phone} onChange={(e) => setPhone(e.target.value)} />
            </div>
            <div>
              <label>Role</label>
              <select value={role} onChange={(e) => setRole(e.target.value as Role)}>
                {roles.map((r) => <option key={r} value={r}>{r}</option>)}
              </select>
            </div>
          </div>
          {role === "student" && (
            <>
              <label>Enrol into class (optional)</label>
              <select value={classId} onChange={(e) => setClassId(e.target.value)}>
                <option value="">No class yet</option>
                {classes.map((c) => (
                  <option key={c.id} value={c.id}>{c.name} · {(c as any).batches?.label}</option>
                ))}
              </select>
              <label className="inline-check">
                <input type="checkbox" checked={returning} onChange={(e) => setReturning(e.target.checked)} />
                Returning student (was with us before, now using a new email)
              </label>
              {returning && (
                <>
                  <label>Their previous record</label>
                  <select required value={previousId} onChange={(e) => setPreviousId(e.target.value)}>
                    <option value="" disabled>Select…</option>
                    {prevChoices.map((p) => (
                      <option key={p.id} value={p.id}>{p.full_name} · {fmtRoll(p.roll_no, p.roll_year) || p.email}</option>
                    ))}
                  </select>
                  <p style={{ fontSize: 12.5, color: "var(--muted)", marginTop: 4 }}>
                    When they first sign in with the new email, all their history (roll number, classes,
                    fees, library, attendance) moves onto the new account automatically. If they are
                    returning with the SAME email, do not add them again: just edit their old account
                    and tick "Account active".
                  </p>
                </>
              )}
            </>
          )}
          {role === "facility_staff" && (
            <p style={{ fontSize: 12.5, color: "var(--muted)", marginTop: 4 }}>
              After they first sign in, open Edit on their row to choose which facilities they run.
            </p>
          )}
          <label className="inline-check">
            <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} />
            Signed consent form is on file
          </label>
          {err && <div className="form-error">{err}</div>}
          <button className="btn-gold" disabled={busy}>{busy ? "Saving…" : "Save and continue"}</button>
        </form>
      )}

      {step === 2 && (
        <div>
          <BiodataForm kind={kind} value={draft} onChange={(p) => setDraft({ ...draft, ...p })} />
          {err && <div className="form-error">{err}</div>}
          <div className="row-actions" style={{ marginTop: 18 }}>
            <button className="btn-gold" disabled={busy} onClick={() => saveBiodata(false)}>{busy ? "Saving…" : "Save and continue"}</button>
            <button className="btn-plain" disabled={busy} onClick={() => saveBiodata(true)}>Skip for now</button>
          </div>
        </div>
      )}

      {step === 3 && (
        <div>
          <label>Photo (used on their profile and student ID card)</label>
          <input type="file" accept="image/*" onChange={(e) => setPhotoFile(e.target.files?.[0] ?? null)} />
          {photoFile && (
            <img src={URL.createObjectURL(photoFile)} alt="preview"
              style={{ width: 110, height: 130, objectFit: "cover", borderRadius: 12, border: "2px solid var(--gold)", marginTop: 12 }} />
          )}
          {err && <div className="form-error">{err}</div>}
          <div className="row-actions" style={{ marginTop: 18 }}>
            <button className="btn-gold" disabled={busy || !photoFile} onClick={() => savePhoto(false)}>{busy ? "Uploading…" : "Upload and finish"}</button>
            <button className="btn-plain" disabled={busy} onClick={() => savePhoto(true)}>Finish without photo</button>
          </div>
        </div>
      )}
    </Modal>
  );
}

function PayModal({ person, onClose }: { person: Profile; onClose: () => void }) {
  const [staffType, setStaffType] = useState("full_time");
  const [salary, setSalary] = useState("0");
  const [hourly, setHourly] = useState("");
  const [loaded, setLoaded] = useState(false);
  const [err, setErr] = useState("");
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    supabase.from("staff_pay").select("*").eq("staff_id", person.id).maybeSingle().then(({ data }) => {
      if (data) {
        setStaffType((data as any).staff_type);
        setSalary(String((data as any).monthly_salary));
        setHourly((data as any).hourly_rate == null ? "" : String((data as any).hourly_rate));
      }
      setLoaded(true);
    });
  }, [person.id]);

  const visiting = staffType === "visiting";

  async function save(e: FormEvent) {
    e.preventDefault(); setErr(""); setSaved(false);
    const { error } = await supabase.from("staff_pay").upsert({
      staff_id: person.id, staff_type: staffType,
      monthly_salary: visiting ? 0 : Number(salary) || 0,
      hourly_rate: visiting ? (hourly === "" ? null : Number(hourly)) : null,
      updated_at: new Date().toISOString(),
    });
    if (error) { setErr(error.message); return; }
    setSaved(true);
  }

  return (
    <Modal title={`Pay: ${person.full_name}`} onClose={onClose}>
      {!loaded ? null : (
        <form onSubmit={save}>
          <label>Employment type</label>
          <select value={staffType} onChange={(e) => { setStaffType(e.target.value); setSaved(false); }}>
            <option value="full_time">Full time (monthly salary)</option>
            <option value="contract">Contract (monthly salary)</option>
            <option value="visiting">Visiting (paid per hour taught)</option>
          </select>
          <label style={visiting ? { color: "var(--muted)" } : undefined}>Monthly salary (Rs)</label>
          <input type="number" min="0" value={visiting ? "" : salary} disabled={visiting}
            placeholder={visiting ? "not used for visiting staff" : ""}
            onChange={(e) => setSalary(e.target.value)} />
          <label style={!visiting ? { color: "var(--muted)" } : undefined}>Hourly rate (Rs)</label>
          <input type="number" min="0" value={visiting ? hourly : ""} disabled={!visiting}
            placeholder={visiting ? "" : "only for visiting staff"}
            onChange={(e) => setHourly(e.target.value)} />
          <p style={{ fontSize: 12.5, color: "var(--muted)", marginTop: 8 }}>
            Visible only to the super admin and accounts officer. Used by the salary sheet and payroll.
          </p>
          {err && <div className="form-error">{err}</div>}
          {saved && <Badge tone="green">Saved</Badge>}
          <button className="btn-gold">Save pay details</button>
        </form>
      )}
    </Modal>
  );
}

function InviteModal({ title, roles, classes, invite, createdBy, onClose, onSaved }: {
  title: string; roles: Role[]; classes: Klass[]; invite?: Invite; createdBy: string;
  onClose: () => void; onSaved: () => void;
}) {
  const [email, setEmail] = useState(invite?.email ?? "");
  const [name, setName] = useState(invite?.full_name ?? "");
  const [phone, setPhone] = useState(invite?.phone ?? "");
  const [role, setRole] = useState<Role>(invite?.role ?? "student");
  const [classId, setClassId] = useState(invite?.class_id ?? "");
  const [consent, setConsent] = useState(invite?.consent_on_file ?? false);
  const [err, setErr] = useState("");

  async function save(e: FormEvent) {
    e.preventDefault(); setErr("");
    const row = {
      email: email.trim().toLowerCase(), full_name: name, phone, role,
      class_id: role === "student" && classId ? classId : null,
      consent_on_file: consent,
    };
    const { error } = invite
      ? await supabase.from("invites").update(row).eq("id", invite.id)
      : await supabase.from("invites").insert({ ...row, created_by: createdBy });
    if (error) { setErr(error.message); return; }
    onSaved();
  }

  return (
    <Modal title={title} onClose={onClose}>
      <form onSubmit={save}>
        <label>Full name</label>
        <input required value={name} onChange={(e) => setName(e.target.value)} />
        <label>Email (they will sign in with this)</label>
        <input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
        <div className="form-row">
          <div>
            <label>Phone</label>
            <input value={phone} onChange={(e) => setPhone(e.target.value)} />
          </div>
          <div>
            <label>Role</label>
            <select value={role} onChange={(e) => setRole(e.target.value as Role)}>
              {roles.map((r) => <option key={r} value={r}>{r}</option>)}
            </select>
          </div>
        </div>
        {role === "student" && (
          <>
            <label>Enrol into class (optional)</label>
            <select value={classId} onChange={(e) => setClassId(e.target.value)}>
              <option value="">No class yet</option>
              {classes.map((c) => (
                <option key={c.id} value={c.id}>{c.name} · {(c as any).batches?.label}</option>
              ))}
            </select>
          </>
        )}
        <label className="inline-check">
          <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} />
          Signed consent form is on file
        </label>
        {err && <div className="form-error">{err}</div>}
        <button className="btn-gold">{invite ? "Save changes" : "Add person"}</button>
      </form>
    </Modal>
  );
}

function EditPersonModal({ person, roles, me, onClose, onSaved }: {
  person: Profile; roles: Role[]; me: Profile; onClose: () => void; onSaved: () => void;
}) {
  const [name, setName] = useState(person.full_name);
  const [phone, setPhone] = useState(person.phone);
  const [role, setRole] = useState<Role>(person.role);
  const [consent, setConsent] = useState(person.consent_on_file);
  const [active, setActive] = useState(person.active);
  const [facilities, setFacilities] = useState<{ id: string; name: string }[]>([]);
  const [assigned, setAssigned] = useState<Set<string>>(new Set());
  const [err, setErr] = useState("");
  const editingSelf = person.id === me.id;
  const canChangeRole = !editingSelf && (me.role === "superadmin" || (roles as string[]).includes(person.role));

  useEffect(() => {
    (async () => {
      const [f, a] = await Promise.all([
        supabase.from("facilities").select("id, name").eq("active", true).order("name"),
        supabase.from("facility_staff").select("facility_id").eq("staff_id", person.id),
      ]);
      setFacilities(((f.data as any[]) ?? []));
      setAssigned(new Set(((a.data as any[]) ?? []).map((r) => r.facility_id)));
    })();
  }, [person.id]);

  async function save(e: FormEvent) {
    e.preventDefault(); setErr("");
    const row: Partial<Profile> = { full_name: name, phone, consent_on_file: consent, active };
    if (canChangeRole) row.role = role;
    const { error } = await supabase.from("profiles").update(row).eq("id", person.id);
    if (error) { setErr(error.message); return; }
    if (role === "facility_staff" || person.role === "facility_staff") {
      await supabase.from("facility_staff").delete().eq("staff_id", person.id);
      const want = role === "facility_staff" ? [...assigned] : [];
      if (want.length > 0) {
        const { error: e2 } = await supabase.from("facility_staff")
          .insert(want.map((facility_id) => ({ staff_id: person.id, facility_id })));
        if (e2) { setErr(e2.message); return; }
      }
    }
    onSaved();
  }

  return (
    <Modal title={`Edit: ${person.full_name || person.email}`} onClose={onClose}>
      <form onSubmit={save}>
        <label>Full name</label>
        <input required value={name} onChange={(e) => setName(e.target.value)} />
        <label>Phone</label>
        <input value={phone} onChange={(e) => setPhone(e.target.value)} />
        <label>Role</label>
        <select value={role} disabled={!canChangeRole} onChange={(e) => setRole(e.target.value as Role)}>
          {[...new Set([...roles, person.role])].map((r) => <option key={r} value={r}>{r}</option>)}
        </select>
        {editingSelf && <p style={{ fontSize: 12.5, color: "var(--muted)", marginTop: 4 }}>You cannot change your own role.</p>}
        {role === "facility_staff" && (
          <>
            <label>Runs which facilities?</label>
            {facilities.length === 0 && <p style={{ fontSize: 13, color: "var(--muted)" }}>No active facilities exist yet.</p>}
            {facilities.map((f) => (
              <label className="inline-check" key={f.id} style={{ marginTop: 6 }}>
                <input type="checkbox" checked={assigned.has(f.id)}
                  onChange={(e) => {
                    const next = new Set(assigned);
                    if (e.target.checked) next.add(f.id); else next.delete(f.id);
                    setAssigned(next);
                  }} />
                {f.name}
              </label>
            ))}
          </>
        )}
        <label className="inline-check">
          <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} />
          Signed consent form is on file
        </label>
        {!editingSelf && (
          <label className="inline-check">
            <input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} />
            Account active (untick to block sign-in)
          </label>
        )}
        <p style={{ fontSize: 12.5, color: "var(--muted)", marginTop: 8 }}>
          To change an email: add the person again with the new email and tick "returning student",
          choosing this record. Their history moves over when they first sign in.
        </p>
        {err && <div className="form-error">{err}</div>}
        <button className="btn-gold">Save changes</button>
      </form>
    </Modal>
  );
}
