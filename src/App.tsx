import { useEffect, useState } from "react";
import { Routes, Route, Navigate } from "react-router-dom";
import { useAuth } from "./auth/AuthContext";
import { supabase } from "./lib/supabase";
import Login from "./auth/Login";
import Layout from "./components/Layout";
import { Crest, Spinner } from "./components/ui";
import PersonDetail from "./pages/admin/PersonDetail";

import StudentDashboard from "./pages/student/Dashboard";
import StudentHomework from "./pages/student/Homework";
import StudentAttendance from "./pages/student/Attendance";
import StudentGrades from "./pages/student/Grades";
import StudentFacilities from "./pages/student/Facilities";
import StudentFees from "./pages/student/Fees";
import StudentLibrary from "./pages/student/Library";
import Timetable from "./pages/shared/Timetable";
import Events from "./pages/shared/Events";
import MyPay from "./pages/shared/MyPay";
import MyAccount from "./pages/shared/MyAccount";
import FacilityStaffDashboard from "./pages/facility/Dashboard";
import FacilitiesAdmin from "./pages/admin/FacilitiesAdmin";
import LibraryAdmin from "./pages/admin/LibraryAdmin";
import Billing from "./pages/accounts/Billing";
import Payroll from "./pages/accounts/Payroll";
import Reports from "./pages/superadmin/Reports";
import AuditLog from "./pages/superadmin/AuditLog";

import TeacherDashboard from "./pages/teacher/Dashboard";
import TeacherClasses from "./pages/teacher/Classes";
import ClassDetail from "./pages/teacher/ClassDetail";

import AdminDashboard from "./pages/admin/Dashboard";
import People from "./pages/admin/People";
import Courses from "./pages/admin/Courses";
import AdminClasses from "./pages/admin/Classes";
import AdminClassDetail from "./pages/admin/ClassDetail";

function Suspended() {
  const { signOut, profile } = useAuth();
  const [amount, setAmount] = useState<number | null>(null);
  useEffect(() => {
    (async () => {
      const [inv, pay] = await Promise.all([
        supabase.from("invoices").select("id, amount, status")
          .eq("student_id", profile!.id).in("status", ["unpaid", "partial"]),
        supabase.from("payments").select("invoice_id, amount"),
      ]);
      const paidBy: Record<string, number> = {};
      ((pay.data as any[]) ?? []).forEach((p) => { paidBy[p.invoice_id] = (paidBy[p.invoice_id] ?? 0) + Number(p.amount); });
      const due = ((inv.data as any[]) ?? []).reduce((a, i) => a + Math.max(0, Number(i.amount) - (paidBy[i.id] ?? 0)), 0);
      setAmount(due);
    })();
  }, []);
  return (
    <div className="login-wrap">
      <div className="login-card">
        <div className="login-brand"><Crest width={130} /></div>
        <h1>Account on hold</h1>
        <p className="login-sub">
          Assalamu alaikum. Your portal access is paused because this month's fee has not
          been received yet{amount != null && amount > 0 ? ` (outstanding: Rs ${amount.toLocaleString()})` : ""}.
          Please visit the accounts office to pay in cash, and your access returns immediately.
        </p>
        <p className="login-sub">Questions? WhatsApp the office: +92 305 2721905</p>
        <button className="btn-plain" onClick={signOut}>Sign out</button>
      </div>
    </div>
  );
}

function Pending() {
  const { signOut, profile, session, refreshProfile } = useAuth();
  const [checking, setChecking] = useState(false);
  const [msg, setMsg] = useState("");

  async function checkAgain() {
    setChecking(true); setMsg("");
    try {
      const { data } = await supabase.rpc("claim_my_invite");
      await refreshProfile();
      if (!data) setMsg("Still not registered. Please ask the office to add this exact email address.");
    } catch {
      setMsg("Could not check right now. Try again in a moment.");
    }
    setChecking(false);
  }

  return (
    <div className="login-wrap">
      <div className="login-card">
        <div className="login-brand"><Crest width={130} /></div>
        <h1>Almost there</h1>
        <p className="login-sub">
          Your account ({profile?.email || session?.user.email}) is not yet registered with the institute.
          If the office has just added you, press the button below.
        </p>
        <button className="btn-gold" style={{ width: "100%" }} disabled={checking} onClick={checkAgain}>
          {checking ? "Checking…" : "I have been added, check again"}
        </button>
        {msg && <p className="login-sub" style={{ marginTop: 12 }}>{msg}</p>}
        <button className="btn-plain" style={{ marginTop: 10 }} onClick={signOut}>Sign out</button>
      </div>
    </div>
  );
}

export default function App() {
  const { session, profile, loading } = useAuth();

  if (loading) return <div className="login-wrap"><Spinner /></div>;
  if (!session) return <Login />;
  if (!profile || profile.role === "pending" || !profile.active) return <Pending />;
  if (profile.role === "student" && profile.suspended) return <Suspended />;

  const role = profile.role;

  return (
    <Routes>
      <Route element={<Layout />}>
        {role === "student" && (
          <>
            <Route path="/" element={<StudentDashboard />} />
            <Route path="/timetable" element={<Timetable />} />
            <Route path="/homework" element={<StudentHomework />} />
            <Route path="/attendance" element={<StudentAttendance />} />
            <Route path="/grades" element={<StudentGrades />} />
            <Route path="/facilities" element={<StudentFacilities />} />
            <Route path="/library" element={<StudentLibrary />} />
            <Route path="/fees" element={<StudentFees />} />
            <Route path="/events" element={<Events />} />
          </>
        )}
        {role === "teacher" && (
          <>
            <Route path="/" element={<TeacherDashboard />} />
            <Route path="/classes" element={<TeacherClasses />} />
            <Route path="/classes/:id" element={<ClassDetail />} />
            <Route path="/timetable" element={<Timetable />} />
            <Route path="/my-pay" element={<MyPay />} />
            <Route path="/events" element={<Events />} />
          </>
        )}
        {(role === "admin" || role === "superadmin") && (
          <>
            <Route path="/" element={<AdminDashboard />} />
            <Route path="/people" element={<People />} />
            <Route path="/people/:id" element={<PersonDetail />} />
            <Route path="/courses" element={<Courses />} />
            <Route path="/classes" element={<AdminClasses />} />
            <Route path="/classes/:id" element={<AdminClassDetail />} />
            <Route path="/facilities" element={<FacilitiesAdmin />} />
            <Route path="/library" element={<LibraryAdmin />} />
            <Route path="/my-pay" element={<MyPay />} />
            {role === "superadmin" && <Route path="/billing" element={<Billing />} />}
            {role === "superadmin" && <Route path="/payroll" element={<Payroll />} />}
            {role === "superadmin" && <Route path="/reports" element={<Reports />} />}
            {role === "superadmin" && <Route path="/audit" element={<AuditLog />} />}
            <Route path="/events" element={<Events />} />
          </>
        )}
        {role === "accounts" && (
          <>
            <Route path="/" element={<Billing />} />
            <Route path="/payroll" element={<Payroll />} />
            <Route path="/my-pay" element={<MyPay />} />
            <Route path="/events" element={<Events />} />
          </>
        )}
        {role === "librarian" && (
          <>
            <Route path="/" element={<LibraryAdmin />} />
            <Route path="/my-pay" element={<MyPay />} />
            <Route path="/events" element={<Events />} />
          </>
        )}
        {role === "facility_staff" && (
          <>
            <Route path="/" element={<FacilityStaffDashboard />} />
            <Route path="/my-pay" element={<MyPay />} />
            <Route path="/events" element={<Events />} />
          </>
        )}
        <Route path="/me" element={<MyAccount />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  );
}
