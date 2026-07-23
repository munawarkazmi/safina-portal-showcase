import { PersonDetails } from "../lib/types";

// One editable draft object shared by the add-person wizard (People)
// and the Edit biodata modal (PersonDetail). Field set follows the
// institute's paper admission and teacher application forms.
export type DetailsDraft = Partial<PersonDetails>;

export function emptyDraft(): DetailsDraft {
  return {};
}

function Sec({ title }: { title: string }) {
  return <div className="bio-sec">{title}</div>;
}

export default function BiodataForm({ kind, value, onChange }: {
  kind: "student" | "staff";
  value: DetailsDraft;
  onChange: (patch: DetailsDraft) => void;
}) {
  const v = value;
  const set = (k: keyof DetailsDraft) => (e: any) => onChange({ [k]: e.target.value });
  const setCheck = (k: keyof DetailsDraft) => (e: any) => onChange({ [k]: e.target.checked });

  return (
    <div>
      <Sec title="Identity" />
      <div className="form-row">
        <div>
          <label>Date of birth</label>
          <input type="date" value={v.date_of_birth ?? ""} onChange={set("date_of_birth")} />
        </div>
        <div>
          <label>{kind === "student" ? "B-Form / CNIC / passport no" : "CNIC"}</label>
          <input value={v.id_number ?? ""} onChange={set("id_number")} />
        </div>
      </div>
      <div className="form-row">
        <div>
          <label>Nationality</label>
          <input value={v.nationality ?? ""} onChange={set("nationality")} />
        </div>
        <div>
          <label>Marital status</label>
          <select value={v.marital_status ?? ""} onChange={set("marital_status")}>
            <option value="">Not stated</option>
            <option>Single</option><option>Married</option><option>Widowed</option><option>Divorced</option>
          </select>
        </div>
      </div>
      {kind === "staff" && (
        <>
          <label>Father's / husband's name</label>
          <input value={v.father_or_husband_name ?? ""} onChange={set("father_or_husband_name")} />
        </>
      )}
      {kind === "student" && (
        <div className="form-row">
          <div>
            <label>Number of children</label>
            <input type="number" min="0" value={v.children_count ?? ""} onChange={(e) => onChange({ children_count: e.target.value === "" ? null : Number(e.target.value) })} />
          </div>
          <div>
            <label>Blood group</label>
            <input value={v.blood_group ?? ""} onChange={set("blood_group")} placeholder="e.g. B+" />
          </div>
        </div>
      )}

      <Sec title="Contact" />
      <label>Residential address</label>
      <input value={v.address ?? ""} onChange={set("address")} />
      <div className="form-row">
        <div>
          <label>City</label>
          <input value={v.city ?? ""} onChange={set("city")} />
        </div>
        <div>
          <label>Languages spoken / read</label>
          <input value={v.languages ?? ""} onChange={set("languages")} placeholder="e.g. Urdu, English" />
        </div>
      </div>

      {kind === "student" && (
        <>
          <Sec title="Emergency and pick-up" />
          <div className="form-row">
            <div>
              <label>Emergency contact name</label>
              <input value={v.emergency_name ?? ""} onChange={set("emergency_name")} />
            </div>
            <div>
              <label>Relationship</label>
              <input value={v.emergency_relation ?? ""} onChange={set("emergency_relation")} />
            </div>
          </div>
          <label>Emergency phone</label>
          <input value={v.emergency_phone ?? ""} onChange={set("emergency_phone")} />
          <label>Authorised pick-up persons (name, relationship, phone)</label>
          <textarea rows={2} value={v.pickup_persons ?? ""} onChange={set("pickup_persons")} />
          <label className="inline-check">
            <input type="checkbox" checked={v.may_travel_alone ?? false} onChange={setCheck("may_travel_alone")} />
            May travel unaccompanied
          </label>

          <Sec title="Health" />
          <div className="form-row">
            <div>
              <label>Allergies</label>
              <input value={v.allergies ?? ""} onChange={set("allergies")} />
            </div>
            <div>
              <label>Medical conditions</label>
              <input value={v.medical_conditions ?? ""} onChange={set("medical_conditions")} />
            </div>
          </div>
          <div className="form-row">
            <div>
              <label>Regular medication</label>
              <input value={v.medication ?? ""} onChange={set("medication")} />
            </div>
            <div>
              <label>Family doctor / hospital + phone</label>
              <input value={v.doctor_contact ?? ""} onChange={set("doctor_contact")} />
            </div>
          </div>
          <label>Learning needs</label>
          <input value={v.learning_needs ?? ""} onChange={set("learning_needs")} />
          <label className="inline-check">
            <input type="checkbox" checked={v.first_aid_consent ?? false} onChange={setCheck("first_aid_consent")} />
            First-aid consent given
          </label>

          <Sec title="Qur'an and education" />
          <div className="form-row">
            <div>
              <label>Qur'an reading level</label>
              <select value={v.quran_level ?? ""} onChange={set("quran_level")}>
                <option value="">Not stated</option>
                <option>Reads fluently</option><option>Learning</option><option>Not yet</option>
              </select>
            </div>
            <div>
              <label>Juz / para reached</label>
              <input value={v.quran_para ?? ""} onChange={set("quran_para")} />
            </div>
          </div>
          <label>Prior education (qualification, institution, year, result)</label>
          <textarea rows={2} value={v.prior_education ?? ""} onChange={set("prior_education")} />
          <label>Prior Islamic courses (course, institution, year)</label>
          <textarea rows={2} value={v.prior_islamic_courses ?? ""} onChange={set("prior_islamic_courses")} />
          <label>Reason for joining</label>
          <textarea rows={2} value={v.reason_for_joining ?? ""} onChange={set("reason_for_joining")} />
        </>
      )}

      {kind === "staff" && (
        <>
          <Sec title="Teaching profile" />
          <label>Subjects able to teach</label>
          <textarea rows={2} value={v.subjects ?? ""} onChange={set("subjects")} placeholder="e.g. Tajweed, Tafseer, Seerah ﷺ" />
          <label>Qualifications (qualification, institution, year, grade)</label>
          <textarea rows={2} value={v.qualifications ?? ""} onChange={set("qualifications")} />
          <label>Experience (institution, role, from, to)</label>
          <textarea rows={2} value={v.experience ?? ""} onChange={set("experience")} />
          <div className="form-row">
            <div>
              <label>Hifz</label>
              <select value={v.hifz ?? ""} onChange={set("hifz")}>
                <option value="">Not stated</option>
                <option>Complete</option><option>Partial</option><option>None</option>
              </select>
            </div>
            <div>
              <label>Emergency contact (name + phone)</label>
              <input value={v.emergency_name ?? ""} onChange={set("emergency_name")} />
            </div>
          </div>
          <label className="inline-check">
            <input type="checkbox" checked={v.ijazah ?? false} onChange={setCheck("ijazah")} />
            Holds ijazah / sanad
          </label>
        </>
      )}

      <Sec title="Office" />
      <label>Joining date</label>
      <input type="date" value={v.joined_on ?? ""} onChange={set("joined_on")} />
    </div>
  );
}
