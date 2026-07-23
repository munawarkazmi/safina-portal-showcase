import { useEffect, useState } from "react";
import { supabase } from "../../lib/supabase";
import { useAuth } from "../../auth/AuthContext";
import { Loan, fmtDate, todayISO } from "../../lib/types";
import { Card, Spinner, Empty, Badge } from "../../components/ui";

export default function StudentLibrary() {
  const { profile } = useAuth();
  const [loans, setLoans] = useState<Loan[] | null>(null);

  useEffect(() => {
    (async () => {
      const { data } = await supabase.from("book_loans").select("*, books(title, author)")
        .eq("student_id", profile!.id).order("issued_at", { ascending: false });
      setLoans((data as Loan[]) ?? []);
    })();
  }, [profile]);

  if (!loans) return <Spinner />;
  const out = loans.filter((l) => !l.returned_at);
  const history = loans.filter((l) => l.returned_at);
  const today = todayISO();

  return (
    <div>
      <h1 className="page-title">Library</h1>
      <p className="page-sub">Books you have borrowed from the institute's library.</p>
      <Card title="Currently borrowed">
        {out.length === 0 && <Empty text="You have no books out. Visit the library and pick something up." />}
        {out.map((l) => (
          <div className="tt-slot" key={l.id}>
            <span className="tt-name"><b>{(l as any).books?.title}</b>{(l as any).books?.author && ` · ${(l as any).books.author}`}</span>
            {l.due_date && (
              <Badge tone={l.due_date < today ? "red" : "gold"}>
                {l.due_date < today ? `overdue since ${fmtDate(l.due_date)}` : `return by ${fmtDate(l.due_date)}`}
              </Badge>
            )}
          </div>
        ))}
      </Card>
      {history.length > 0 && (
        <Card title="Previously borrowed">
          <div className="tbl-scroll">
            <table className="tbl">
              <tbody>
                {history.map((l) => (
                  <tr key={l.id}>
                    <td><b>{(l as any).books?.title}</b></td>
                    <td>{fmtDate(l.issued_at.slice(0, 10))}</td>
                    <td><Badge tone="green">returned</Badge></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}
    </div>
  );
}
