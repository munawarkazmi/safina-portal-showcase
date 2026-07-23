import { NavLink, Outlet } from "react-router-dom";
import { useState } from "react";
import { useAuth } from "../auth/AuthContext";
import { Crest } from "./ui";
import CommandK from "./CommandK";
import { UndoToasts } from "./Undo";

function openSearch() { window.dispatchEvent(new Event("open-search")); }

type NavEntry = { to: string; label: string } | { header: string };

const NAV: Record<string, NavEntry[]> = {
  student: [
    { to: "/", label: "Dashboard" },
    { header: "Learning" },
    { to: "/timetable", label: "Timetable" },
    { to: "/homework", label: "Homework" },
    { to: "/attendance", label: "Attendance" },
    { to: "/grades", label: "Grades" },
    { header: "Campus" },
    { to: "/facilities", label: "Facilities" },
    { to: "/library", label: "Library" },
    { header: "Account" },
    { to: "/fees", label: "Fees" },
    { to: "/me", label: "My ID & details" },
    { to: "/events", label: "Events" },
  ],
  teacher: [
    { to: "/", label: "Dashboard" },
    { header: "Teaching" },
    { to: "/classes", label: "My classes" },
    { to: "/timetable", label: "Timetable" },
    { header: "Personal" },
    { to: "/my-pay", label: "My pay" },
    { to: "/events", label: "Events" },
  ],
  admin: [
    { to: "/", label: "Dashboard" },
    { header: "Academics" },
    { to: "/people", label: "People" },
    { to: "/courses", label: "Courses & batches" },
    { to: "/classes", label: "Classes" },
    { header: "Campus" },
    { to: "/facilities", label: "Facilities" },
    { to: "/library", label: "Library" },
    { header: "Personal" },
    { to: "/my-pay", label: "My pay" },
    { to: "/events", label: "Events" },
  ],
  superadmin: [
    { to: "/", label: "Dashboard" },
    { header: "Academics" },
    { to: "/people", label: "People" },
    { to: "/courses", label: "Courses & batches" },
    { to: "/classes", label: "Classes" },
    { header: "Campus" },
    { to: "/facilities", label: "Facilities" },
    { to: "/library", label: "Library" },
    { header: "Finance" },
    { to: "/billing", label: "Billing" },
    { to: "/payroll", label: "Payroll" },
    { to: "/reports", label: "Reports" },
    { header: "Institute" },
    { to: "/events", label: "Events" },
    { to: "/audit", label: "Audit log" },
  ],
  accounts: [
    { to: "/", label: "Billing" },
    { to: "/payroll", label: "Payroll" },
    { header: "Personal" },
    { to: "/my-pay", label: "My pay" },
    { to: "/events", label: "Events" },
  ],
  librarian: [
    { to: "/", label: "Library" },
    { header: "Personal" },
    { to: "/my-pay", label: "My pay" },
    { to: "/events", label: "Events" },
  ],
  facility_staff: [
    { to: "/", label: "My facility" },
    { header: "Personal" },
    { to: "/my-pay", label: "My pay" },
    { to: "/events", label: "Events" },
  ],
};

const ROLE_LABEL: Record<string, string> = {
  student: "Student", teacher: "Teacher", admin: "Admin",
  superadmin: "Super admin", accounts: "Accounts office", librarian: "Librarian",
  facility_staff: "Facility staff",
};

export default function Layout() {
  const { profile, signOut } = useAuth();
  const [open, setOpen] = useState(false);
  const items = NAV[profile?.role ?? "student"] ?? [];

  return (
    <div className="shell">
      <aside className={`sidebar ${open ? "open" : ""}`}>
        <div className="side-brand">
          <Crest width={124} />
          <div className="side-name">Safina Portal</div>
          <div className="side-role">{ROLE_LABEL[profile?.role ?? ""] ?? profile?.role}</div>
        </div>
        <button className="side-search" onClick={() => { setOpen(false); openSearch(); }}>
          <span>Search…</span><kbd>Ctrl K</kbd>
        </button>
        <nav className="side-nav" onClick={() => setOpen(false)}>
          {items.map((i, idx) =>
            "header" in i
              ? <div className="side-group" key={"h" + idx}>{i.header}</div>
              : <NavLink key={i.to} to={i.to} end={i.to === "/"}><span className="nav-dot" />{i.label}</NavLink>
          )}
        </nav>
        <div className="side-foot">
          <NavLink to="/me" className="side-user" onClick={() => setOpen(false)}
            title="My account">{profile?.full_name || profile?.email}</NavLink>
          <button className="btn-plain btn-sm" onClick={signOut}>Sign out</button>
        </div>
      </aside>
      <div className="main-col">
        <header className="topbar">
          <button className="hamburger" onClick={() => setOpen(!open)} aria-label="Menu">☰</button>
          <span className="topbar-title">Safina International</span>
          <button className="hamburger" style={{ marginInlineStart: "auto" }} onClick={openSearch} aria-label="Search">⌕</button>
        </header>
        <main className="content">
          <Outlet />
        </main>
      </div>
      <CommandK />
      <UndoToasts />
    </div>
  );
}
