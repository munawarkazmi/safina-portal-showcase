import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { supabase } from "../../lib/supabase";
import { useAuth } from "../../auth/AuthContext";
import { Card, Spinner } from "../../components/ui";
import { ContentCards, NoticeList, useNotices } from "../../components/DashboardExtras";

export default function AdminDashboard() {
  const { profile } = useAuth();
  const [stats, setStats] = useState<{ students: number; teachers: number; classes: number; invitesPending: number } | null>(null);
  const notices = useNotices();

  useEffect(() => {
    (async () => {
      const [st, te, cl, inv] = await Promise.all([
        supabase.from("profiles").select("id", { count: "exact", head: true }).eq("role", "student"),
        supabase.from("profiles").select("id", { count: "exact", head: true }).eq("role", "teacher"),
        supabase.from("classes").select("id", { count: "exact", head: true }).eq("active", true),
        supabase.from("invites").select("id", { count: "exact", head: true }).eq("claimed", false),
      ]);
      setStats({
        students: st.count ?? 0, teachers: te.count ?? 0,
        classes: cl.count ?? 0, invitesPending: inv.count ?? 0,
      });
    })();
  }, []);

  if (!stats) return <Spinner />;

  return (
    <div>
      <h1 className="page-title">Assalamu alaikum, {profile?.full_name.split(" ")[0] || "admin"}</h1>
      <p className="page-sub">The institute at a glance.</p>
      <ContentCards />
      <NoticeList notices={notices} />
      <div className="grid-3">
        <div className="stat"><div className="n">{stats.students}</div><div className="l">Students</div></div>
        <div className="stat"><div className="n">{stats.teachers}</div><div className="l">Teachers</div></div>
        <div className="stat"><div className="n">{stats.classes}</div><div className="l">Active classes</div></div>
      </div>
      <Card title="Quick actions">
        <div className="row-actions">
          <Link to="/people" className="btn-navy btn-sm">Add a person</Link>
          <Link to="/classes" className="btn-navy btn-sm">Manage classes</Link>
          <Link to="/courses" className="btn-navy btn-sm">Courses & batches</Link>
          <Link to="/events" className="btn-navy btn-sm">Post an event</Link>
        </div>
        {stats.invitesPending > 0 && (
          <p style={{ marginTop: 14, fontSize: 14, color: "var(--muted)" }}>
            {stats.invitesPending} invited {stats.invitesPending === 1 ? "person has" : "people have"} not signed in yet.
          </p>
        )}
      </Card>
    </div>
  );
}
