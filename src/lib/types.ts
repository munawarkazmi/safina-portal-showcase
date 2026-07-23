export type Role = "pending" | "student" | "teacher" | "admin" | "superadmin" | "accounts" | "librarian" | "facility_staff";
export type AttStatus = "present" | "absent" | "late" | "leave";

export interface Profile {
  id: string;
  role: Role;
  full_name: string;
  email: string;
  phone: string;
  consent_on_file: boolean;
  active: boolean;
  suspended?: boolean;
  grace_until?: string | null;
  roll_no?: number | null;
  roll_year?: number | null;
  created_at?: string;
}

export interface SiteContent { key: string; arabic: string; translation: string; reference: string; }
export interface StaffNote {
  id: string; profile_id: string; author_id: string; note: string; created_at: string;
  author?: { full_name: string; role: string };
}

export interface PersonDetails {
  id: string;
  profile_id: string | null;
  invite_id: string | null;
  photo_path: string | null;
  date_of_birth: string | null;
  nationality: string;
  id_number: string;
  address: string;
  city: string;
  marital_status: string;
  languages: string;
  emergency_name: string;
  emergency_relation: string;
  emergency_phone: string;
  quran_level: string;
  quran_para: string;
  prior_education: string;
  prior_islamic_courses: string;
  pickup_persons: string;
  may_travel_alone: boolean | null;
  allergies: string;
  medical_conditions: string;
  medication: string;
  blood_group: string;
  doctor_contact: string;
  learning_needs: string;
  first_aid_consent: boolean | null;
  reason_for_joining: string;
  children_count: number | null;
  father_or_husband_name: string;
  subjects: string;
  qualifications: string;
  experience: string;
  hifz: string;
  ijazah: boolean | null;
  joined_on: string | null;
}

// SI-260001: SI + 2-digit joining year + 4-digit number (restarts each year)
export function fmtRoll(n: number | null | undefined, year: number | null | undefined): string {
  if (n == null || year == null) return "";
  return "SI-" + String(year % 100).padStart(2, "0") + String(n).padStart(4, "0");
}

export interface Facility {
  id: string; name: string; kind: "subscription" | "session"; details: string;
  price: number; member_price: number | null; capacity: number | null; active: boolean;
  unit_label: string | null;
}
export interface FacilitySlot { id: string; facility_id: string; weekday: number; start_time: string; end_time: string; capacity: number; archived?: boolean; }
export interface Ticket {
  id: string; facility_id: string; slot_id: string; student_id: string; on_date: string;
  start_time: string; end_time: string; code: string; price: number;
  status: "active" | "cancelled" | "used" | "expired"; facilities?: Facility; profiles?: Profile;
}
export interface Subscription {
  id: string; facility_id: string; student_id: string; started_on: string; ended_on: string | null;
  quantity: number; recurring: boolean; trial: boolean; locked_from: string | null; expires_on: string | null;
  facilities?: Facility; profiles?: Profile;
}
export interface Book { id: string; title: string; author: string; copies: number; notes: string; active: boolean; }
export interface Loan { id: string; book_id: string; student_id: string; issued_at: string; due_date: string | null; returned_at: string | null; books?: Book; profiles?: Profile; }
export interface Invoice {
  id: string; student_id: string; amount: number; discount: number; status: "unpaid" | "partial" | "paid" | "waived";
  due_date: string | null; month: number; year: number; created_at: string; kind?: "monthly" | "extra"; profiles?: Profile;
}
export interface InvoiceItem { id: string; invoice_id: string; kind: string; description: string; amount: number; }
export interface Payment { id: string; invoice_id: string; amount: number; method: string; received_at: string; note: string; }
export interface PriceOverride { id: string; student_id: string; facility_id: string | null; amount: number; note: string; facilities?: Facility; profiles?: Profile; }

export const MONTHS = ["January","February","March","April","May","June","July","August","September","October","November","December"];

export interface Course { id: string; name: string; description: string; audience: string; active: boolean; }
export interface Batch { id: string; course_id: string; label: string; start_date: string | null; end_date: string | null; active: boolean; courses?: Course; }
export interface Klass { id: string; batch_id: string; name: string; teacher_id: string | null; active: boolean; batches?: Batch; teacher?: Profile; }
export interface Enrollment { id: string; class_id: string; student_id: string; profiles?: Profile; classes?: Klass; }
export interface Slot { id: string; class_id: string; weekday: number; start_time: string; end_time: string; room: string; classes?: Klass; }
export interface Homework {
  id: string; class_id: string; teacher_id: string; title: string; details: string;
  due_date: string | null; allow_submissions: boolean; total_marks: number | null; created_at: string;
  archived?: boolean;
  classes?: Klass;
}
export interface Submission { id: string; homework_id: string; student_id: string; file_path: string; note: string; submitted_at: string; profiles?: Profile; }
export interface Grade { id: string; homework_id: string; student_id: string; marks: number; remarks: string; homework?: Homework; }
export interface Attendance { id: string; class_id: string; student_id: string; on_date: string; status: AttStatus; classes?: Klass; }
export interface EventRow { id: string; title: string; details: string; event_date: string; audience: string; archived: boolean; }
export interface Invite {
  id: string; email: string; full_name: string; phone: string; role: Role;
  class_id: string | null; consent_on_file: boolean; claimed: boolean; created_at: string;
  previous_profile_id: string | null;
}

export const WEEKDAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

export function fmtDate(d: string | null | undefined): string {
  if (!d) return "";
  return new Date(d + (d.length === 10 ? "T00:00:00" : "")).toLocaleDateString("en-GB", {
    day: "numeric", month: "short", year: "numeric",
  });
}
export function fmtTime(t: string): string {
  const [h, m] = t.split(":").map(Number);
  const ap = h >= 12 ? "pm" : "am";
  const hh = h % 12 === 0 ? 12 : h % 12;
  return `${hh}:${String(m).padStart(2, "0")} ${ap}`;
}
export function todayISO(): string {
  return new Date().toISOString().slice(0, 10);
}
