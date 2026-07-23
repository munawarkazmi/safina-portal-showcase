import { useEffect, useState } from "react";
import { supabase } from "../../lib/supabase";
import { useAuth } from "../../auth/AuthContext";
import { Invoice, InvoiceItem, MONTHS, Payment, fmtDate, todayISO } from "../../lib/types";
import { Card, Spinner, Empty, Badge, statusTone } from "../../components/ui";

interface PreviewLine { description: string; amount: number; done?: boolean }
interface Preview { tuition: PreviewLine[]; subscriptions: PreviewLine[]; sessions: PreviewLine[] }

export default function StudentFees() {
  const { profile } = useAuth();
  const [invoices, setInvoices] = useState<Invoice[] | null>(null);
  const [items, setItems] = useState<Record<string, InvoiceItem[]>>({});
  const [payments, setPayments] = useState<Record<string, Payment[]>>({});
  const [preview, setPreview] = useState<Preview | null>(null);

  useEffect(() => {
    (async () => {
      const { data: pv } = await supabase.rpc("my_fee_preview");
      if (pv) setPreview(pv as Preview);
      const { data: inv } = await supabase.from("invoices").select("*")
        .eq("student_id", profile!.id).order("year", { ascending: false }).order("month", { ascending: false })
        .order("created_at", { ascending: false });
      const list = (inv as Invoice[]) ?? [];
      setInvoices(list);
      if (list.length > 0) {
        const ids = list.map((i) => i.id);
        const [it, pay] = await Promise.all([
          supabase.from("invoice_items").select("*").in("invoice_id", ids),
          supabase.from("payments").select("*").in("invoice_id", ids).order("received_at"),
        ]);
        const im: Record<string, InvoiceItem[]> = {};
        ((it.data as InvoiceItem[]) ?? []).forEach((r) => { (im[r.invoice_id] ??= []).push(r); });
        setItems(im);
        const pm: Record<string, Payment[]> = {};
        ((pay.data as Payment[]) ?? []).forEach((r) => { (pm[r.invoice_id] ??= []).push(r); });
        setPayments(pm);
      }
    })();
  }, [profile]);

  if (!invoices) return <Spinner />;

  const today = todayISO();
  const paidOf = (inv: Invoice) => (payments[inv.id] ?? []).reduce((a, p) => a + Number(p.amount), 0);
  const open = invoices.filter((i) => i.status === "unpaid" || i.status === "partial");
  const owed = open.reduce((a, i) => a + Math.max(0, Number(i.amount) - paidOf(i)), 0);
  const dues = open.map((i) => i.due_date).filter(Boolean) as string[];
  const nextDue = dues.length ? dues.sort()[0] : null;
  const overdueSince = dues.filter((d) => d < today).sort()[0] ?? null;

  const previewTotal = preview
    ? [...preview.tuition, ...preview.subscriptions, ...preview.sessions].reduce((a, l) => a + Number(l.amount), 0)
    : 0;

  return (
    <div>
      <h1 className="page-title">Fees</h1>
      <p className="page-sub">One glance: what to pay now, what is coming next month, and your bill history.</p>

      {owed > 0 ? (
        <div className={`pay-hero ${overdueSince ? "pay-hero-overdue" : ""}`}>
          <div className="pay-hero-label">To pay now</div>
          <div className="pay-hero-amount">Rs {owed.toLocaleString()}</div>
          <div className="pay-hero-line">
            {overdueSince
              ? <>Overdue since <b>{fmtDate(overdueSince)}</b>. Please pay in cash at the office to avoid your account being paused.</>
              : nextDue
                ? <>Pay in cash at the office by <b>{fmtDate(nextDue)}</b>.</>
                : <>Pay in cash at the office.</>}
          </div>
        </div>
      ) : (
        <div className="pay-hero pay-hero-clear">
          <div className="pay-hero-label">To pay now</div>
          <div className="pay-hero-amount">Rs 0</div>
          <div className="pay-hero-line">Nothing to pay. You're all clear.</div>
        </div>
      )}

      {preview && previewTotal > 0 && (
        <Card title="Next month's bill (building up)" action={<Badge tone="grey">not due yet</Badge>}>
          <div className="tbl-scroll">
            <table className="tbl">
              <tbody>
                {preview.tuition.map((l, i) => (
                  <tr key={"t" + i}><td>{l.description}</td><td /><td style={{ textAlign: "right" }}>Rs {Number(l.amount).toLocaleString()}</td></tr>
                ))}
                {preview.subscriptions.map((l, i) => (
                  <tr key={"s" + i}>
                    <td>{l.description}</td>
                    <td><Badge tone="green">monthly</Badge></td>
                    <td style={{ textAlign: "right" }}>Rs {Number(l.amount).toLocaleString()}</td>
                  </tr>
                ))}
                {preview.sessions.map((l, i) => (
                  <tr key={"x" + i}>
                    <td>{l.description}</td>
                    <td>{l.done
                      ? <Badge tone="gold">will be on next bill</Badge>
                      : <Badge tone="grey">after your appointment</Badge>}</td>
                    <td style={{ textAlign: "right" }}>Rs {Number(l.amount).toLocaleString()}</td>
                  </tr>
                ))}
                <tr>
                  <td><b>Expected total</b></td><td />
                  <td style={{ textAlign: "right" }}><b>Rs {previewTotal.toLocaleString()}</b></td>
                </tr>
              </tbody>
            </table>
          </div>
          <p style={{ fontSize: 12.5, color: "var(--muted)", marginTop: 8 }}>
            This becomes a real bill on the 1st of next month, due by the 9th. It is not part of
            "to pay now". Joining a facility mid-month is billed separately at the time, for the
            remaining days of that month.
          </p>
        </Card>
      )}

      {invoices.length === 0 && <Card><Empty text="No bills yet. Your first bill appears at the start of the month." /></Card>}
      {invoices.map((inv) => {
        const its = items[inv.id] ?? [];
        const paid = paidOf(inv);
        const overdue = (inv.status === "unpaid" || inv.status === "partial") && inv.due_date != null && inv.due_date < today;
        const label = inv.status === "paid" ? "paid"
          : inv.status === "waived" ? "waived"
          : inv.status === "partial" ? (overdue ? "partly paid · overdue" : "partly paid")
          : overdue ? "unpaid · overdue" : "unpaid";
        const title = `${MONTHS[inv.month - 1]} ${inv.year}${inv.kind === "extra" ? " · mid-month bill" : ""}`;
        return (
          <Card key={inv.id} title={title}
            action={<Badge tone={overdue ? "red" : statusTone(inv.status)}>{label}</Badge>}>
            <div className="tbl-scroll">
              <table className="tbl">
                <tbody>
                  {its.map((it) => (
                    <tr key={it.id}>
                      <td>{it.description}</td>
                      <td style={{ textAlign: "right" }}>Rs {Number(it.amount).toLocaleString()}</td>
                    </tr>
                  ))}
                  <tr>
                    <td><b>Total</b>{inv.due_date && <span style={{ color: "var(--muted)", fontSize: 13 }}> · due {fmtDate(inv.due_date)}</span>}</td>
                    <td style={{ textAlign: "right" }}><b>Rs {Number(inv.amount).toLocaleString()}</b></td>
                  </tr>
                  {paid > 0 && (
                    <tr>
                      <td style={{ color: "var(--muted)" }}>Paid so far</td>
                      <td style={{ textAlign: "right", color: "#22754a", fontWeight: 700 }}>Rs {paid.toLocaleString()}</td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </Card>
        );
      })}
    </div>
  );
}
