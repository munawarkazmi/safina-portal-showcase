import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { supabase } from "../../lib/supabase";
import { useAuth } from "../../auth/AuthContext";
import { Enrollment, PersonDetails, fmtDate, fmtRoll } from "../../lib/types";
import { Card, Spinner, Badge, Avatar, Empty } from "../../components/ui";

const ROLE_LABEL: Record<string, string> = {
  student: "Student", teacher: "Teacher", admin: "Admin",
  superadmin: "Super admin", accounts: "Accounts office", librarian: "Librarian",
  facility_staff: "Facility staff",
};

export default function MyAccount() {
  const { profile } = useAuth();
  const [details, setDetails] = useState<PersonDetails | null>(null);
  const [enrolments, setEnrolments] = useState<Enrollment[]>([]);
  const [loading, setLoading] = useState(true);
  const [lostMsg, setLostMsg] = useState("");
  const [lostErr, setLostErr] = useState("");
  const isStudent = profile?.role === "student";

  useEffect(() => {
    (async () => {
      if (!profile) return;
      const [d, e] = await Promise.all([
        supabase.from("person_details").select("*").eq("profile_id", profile.id).maybeSingle(),
        isStudent
          ? supabase.from("enrollments").select("*, classes(name, batches(label, courses(name)))").eq("student_id", profile.id)
          : Promise.resolve({ data: [] } as any),
      ]);
      setDetails((d.data as PersonDetails) ?? null);
      setEnrolments((e.data as Enrollment[]) ?? []);
      setLoading(false);
    })();
  }, [profile]);

  if (loading || !profile) return <Spinner />;

  const classNames = enrolments.map((e) => (e as any).classes?.name).filter(Boolean).join(", ");
  const courseNames = [...new Set(enrolments.map((e) => {
    const b = (e as any).classes?.batches;
    return b ? `${b.courses?.name ?? ""}${b.label ? ` · ${b.label}` : ""}` : "";
  }).filter(Boolean))].join(", ");

  // Card printing is office-only: staff print from the person's profile page.
  async function reportLost() {
    if (!window.confirm(
      "Report your card as lost? A Rs 500 replacement charge will be added to your bills (payable within 7 days). Pay at the office and collect your new card there.")) return;
    setLostErr(""); setLostMsg("");
    const { data, error } = await supabase.rpc("request_card_replacement");
    if (error) { setLostErr(error.message); return; }
    setLostMsg(`Reported. Rs ${Number((data as any)?.amount ?? 500).toLocaleString()} has been added to your bills, due by ${fmtDate((data as any)?.due)}. Pay at the office to collect your new card.`);
  }

  const row = (label: string, value?: string | null) => value
    ? <div className="acct-row"><span className="acct-k">{label}</span><span>{value}</span></div>
    : null;

  return (
    <div>
      <h1 className="page-title">My account</h1>
      <p className="page-sub">Your details as registered with the institute. If something is wrong, tell the office and they will correct it.</p>

      <div className={isStudent ? "grid-2" : undefined}>
        <Card title="Your details">
          <div className="acct-head">
            <Avatar path={details?.photo_path} name={profile.full_name} size={72} />
            <div>
              <div style={{ fontSize: 20, fontWeight: 700, fontFamily: "var(--serif)" }}>{profile.full_name || profile.email}</div>
              <Badge tone="navy">{ROLE_LABEL[profile.role] ?? profile.role}</Badge>
              {isStudent && profile.roll_no != null && <>{" "}<Badge tone="gold">{fmtRoll(profile.roll_no, profile.roll_year)}</Badge></>}
            </div>
          </div>
          {row("Email", profile.email)}
          {row("Phone", profile.phone)}
          {row("Date of birth", details?.date_of_birth ? fmtDate(details.date_of_birth) : "")}
          {row("Nationality", details?.nationality)}
          {row("City", details?.city)}
          {row("Languages", details?.languages)}
          {row("Blood group", details?.blood_group)}
          {isStudent && row("Class", classNames)}
          {isStudent && row("Course", courseNames)}
          {!isStudent && row("Subjects", details?.subjects)}
          {row("Joined", details?.joined_on ? fmtDate(details.joined_on) : (profile.created_at ? fmtDate(profile.created_at.slice(0, 10)) : ""))}
          {isStudent && row("Emergency contact",
            details?.emergency_name ? `${details.emergency_name}${details.emergency_phone ? ` · ${details.emergency_phone}` : ""}` : "")}
        </Card>

        {isStudent && (
          <Card title="Student ID" action={<Badge tone="grey">view only</Badge>}>
            <div className="idc">
              <div className="idc-band">
                <span className="idc-title">SAFINA INTERNATIONAL</span>
                <span className="idc-sub">Student identity card</span>
              </div>
              <div className="idc-body">
                <Avatar path={details?.photo_path} name={profile.full_name} size={84} />
                <div className="idc-who">
                  <div className="idc-name">{profile.full_name}</div>
                  {profile.roll_no != null && <span className="idc-roll">{fmtRoll(profile.roll_no, profile.roll_year)}</span>}
                  {courseNames && <div className="idc-row"><span>Course</span>{courseNames}</div>}
                  {details?.date_of_birth && <div className="idc-row"><span>Born</span>{fmtDate(details.date_of_birth)}</div>}
                </div>
              </div>
              <div className="idc-foot"><span>Multan, Pakistan</span><b>portal.safinainternational.com</b></div>
            </div>
            <div style={{ marginTop: 14, fontSize: 13.5, lineHeight: 1.7 }}>
              <p style={{ marginBottom: 6 }}>
                <b>Card rules:</b> wear your card every day at the institute (bands are available
                from the office). Your first card is printed free by the office. If it is lost or
                damaged, a replacement costs <b>Rs 500</b>.
              </p>
              <p style={{ fontSize: 12.5, color: "var(--muted)", marginBottom: 10 }}>
                Forgot your card at home? Showing this screen at the gate is fine for the day.
              </p>
              <button className="btn-plain btn-sm" onClick={reportLost}>I lost my card (request a replacement, Rs 500)</button>
              {lostMsg && (
                <p style={{ fontSize: 13, color: "#22754a", fontWeight: 700, marginTop: 10 }}>
                  {lostMsg} <Link to="/fees" style={{ color: "inherit" }}>View your bills</Link>
                </p>
              )}
              {lostErr && <div className="form-error" style={{ marginTop: 10 }}>{lostErr}</div>}
            </div>
          </Card>
        )}
      </div>

      {isStudent && (
        <Card title="Your full record">
          <p style={{ fontSize: 13, color: "var(--muted)", marginBottom: 12 }}>
            Everything the institute has on file for you. If anything is wrong or has changed,
            tell the office and they will correct it.
          </p>
          {!details && <Empty text="The office has not filled in your biodata yet." />}
          {details && (
            <div className="grid-2" style={{ gap: "4px 22px" }}>
              {row("B-Form / CNIC / passport", details.id_number)}
              {row("Marital status", details.marital_status)}
              {row("Children", details.children_count == null ? "" : String(details.children_count))}
              {row("Address", details.address)}
              {row("Emergency contact", details.emergency_name
                ? `${details.emergency_name}${details.emergency_relation ? ` (${details.emergency_relation})` : ""}${details.emergency_phone ? ` · ${details.emergency_phone}` : ""}` : "")}
              {row("Pick-up persons", details.pickup_persons)}
              {row("May travel alone", details.may_travel_alone == null ? "" : details.may_travel_alone ? "Yes" : "No")}
              {row("Allergies", details.allergies)}
              {row("Medical conditions", details.medical_conditions)}
              {row("Medication", details.medication)}
              {row("Doctor / hospital", details.doctor_contact)}
              {row("Learning needs", details.learning_needs)}
              {row("First-aid consent", details.first_aid_consent == null ? "" : details.first_aid_consent ? "Yes" : "No")}
              {row("Qur'an level", details.quran_level)}
              {row("Juz / para", details.quran_para)}
              {row("Prior education", details.prior_education)}
              {row("Prior Islamic courses", details.prior_islamic_courses)}
              {row("Reason for joining", details.reason_for_joining)}
            </div>
          )}
        </Card>
      )}
    </div>
  );
}
