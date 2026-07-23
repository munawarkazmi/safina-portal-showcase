import { FormEvent, useEffect, useState } from "react";
import { supabase } from "../../lib/supabase";
import { useAuth } from "../../auth/AuthContext";
import { Book, Loan, Profile, fmtDate, fmtRoll, todayISO } from "../../lib/types";
import { Card, Spinner, Empty, Badge, Modal } from "../../components/ui";

export default function LibraryAdmin() {
  const { profile } = useAuth();
  const [books, setBooks] = useState<Book[] | null>(null);
  const [loans, setLoans] = useState<Loan[]>([]);
  const [students, setStudents] = useState<Profile[]>([]);
  const [bookModal, setBookModal] = useState<{ book?: Book } | null>(null);
  const [issueModal, setIssueModal] = useState(false);
  const [filter, setFilter] = useState("");

  async function load() {
    const [b, l, s] = await Promise.all([
      supabase.from("books").select("*").order("title"),
      supabase.from("book_loans").select("*, books(title), profiles:student_id(full_name)").is("returned_at", null).order("issued_at"),
      supabase.from("profiles").select("*").eq("role", "student").eq("active", true).order("full_name"),
    ]);
    setBooks((b.data as Book[]) ?? []);
    setLoans((l.data as Loan[]) ?? []);
    setStudents((s.data as Profile[]) ?? []);
  }
  useEffect(() => { load(); }, []);

  async function markReturned(id: string) {
    await supabase.from("book_loans").update({ returned_at: new Date().toISOString() }).eq("id", id);
    load();
  }

  if (!books) return <Spinner />;
  const outByBook: Record<string, number> = {};
  loans.forEach((l) => { outByBook[l.book_id] = (outByBook[l.book_id] ?? 0) + 1; });
  const shown = books.filter((b) => !filter || b.title.toLowerCase().includes(filter.toLowerCase()) || b.author.toLowerCase().includes(filter.toLowerCase()));
  const today = todayISO();

  return (
    <div>
      <h1 className="page-title">Library</h1>
      <p className="page-sub">The catalogue, and who has what. Issue books to students and mark returns here.</p>

      <Card title="Books on loan" action={<button className="btn-navy btn-sm" onClick={() => setIssueModal(true)}>Issue a book</button>}>
        {loans.length === 0 && <Empty text="No books are out right now." />}
        <div className="tbl-scroll">
          {loans.length > 0 && (
            <table className="tbl">
              <thead><tr><th>Book</th><th>Student</th><th>Due</th><th /></tr></thead>
              <tbody>
                {loans.map((l) => (
                  <tr key={l.id}>
                    <td><b>{(l as any).books?.title}</b></td>
                    <td>{(l as any).profiles?.full_name}</td>
                    <td>{l.due_date
                      ? <Badge tone={l.due_date < today ? "red" : "gold"}>{fmtDate(l.due_date)}</Badge>
                      : "-"}</td>
                    <td><button className="btn-plain btn-sm" onClick={() => markReturned(l.id)}>Mark returned</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </Card>

      <Card title="Catalogue" action={
        <div className="row-actions">
          <input placeholder="Search…" value={filter} onChange={(e) => setFilter(e.target.value)} style={{ width: 180 }} />
          <button className="btn-navy btn-sm" onClick={() => setBookModal({})}>Add book</button>
        </div>
      }>
        {shown.length === 0 && <Empty text="No books found." />}
        <div className="tbl-scroll">
          {shown.length > 0 && (
            <table className="tbl">
              <thead><tr><th>Title</th><th>Author</th><th>Copies</th><th>Available</th><th /></tr></thead>
              <tbody>
                {shown.map((b) => {
                  const out = outByBook[b.id] ?? 0;
                  return (
                    <tr key={b.id}>
                      <td><b>{b.title}</b> {!b.active && <Badge tone="red">hidden</Badge>}</td>
                      <td>{b.author}</td>
                      <td>{b.copies}</td>
                      <td><Badge tone={b.copies - out > 0 ? "green" : "red"}>{b.copies - out}</Badge></td>
                      <td><button className="btn-plain btn-sm" onClick={() => setBookModal({ book: b })}>Edit</button></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      </Card>

      {bookModal && (
        <BookModal book={bookModal.book} onClose={() => setBookModal(null)} onSaved={() => { setBookModal(null); load(); }} />
      )}
      {issueModal && (
        <IssueModal books={books.filter((b) => b.active && b.copies - (outByBook[b.id] ?? 0) > 0)} students={students}
          issuedBy={profile!.id}
          onClose={() => setIssueModal(false)} onSaved={() => { setIssueModal(false); load(); }} />
      )}
    </div>
  );
}

function BookModal({ book, onClose, onSaved }: { book?: Book; onClose: () => void; onSaved: () => void }) {
  const [title, setTitle] = useState(book?.title ?? "");
  const [author, setAuthor] = useState(book?.author ?? "");
  const [copies, setCopies] = useState(book ? String(book.copies) : "1");
  const [notes, setNotes] = useState(book?.notes ?? "");
  const [active, setActive] = useState(book?.active ?? true);
  const [err, setErr] = useState("");

  async function save(e: FormEvent) {
    e.preventDefault(); setErr("");
    const row = { title, author, copies: Number(copies) || 1, notes, active };
    const { error } = book
      ? await supabase.from("books").update(row).eq("id", book.id)
      : await supabase.from("books").insert(row);
    if (error) { setErr(error.message); return; }
    onSaved();
  }

  return (
    <Modal title={book ? `Edit: ${book.title}` : "Add book"} onClose={onClose}>
      <form onSubmit={save}>
        <label>Title</label>
        <input required value={title} onChange={(e) => setTitle(e.target.value)} />
        <label>Author</label>
        <input value={author} onChange={(e) => setAuthor(e.target.value)} />
        <label>Copies</label>
        <input type="number" min="1" value={copies} onChange={(e) => setCopies(e.target.value)} />
        <label>Notes (optional)</label>
        <input value={notes} onChange={(e) => setNotes(e.target.value)} />
        {book && (
          <label className="inline-check">
            <input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} />
            Visible in catalogue
          </label>
        )}
        {err && <div className="form-error">{err}</div>}
        <button className="btn-gold">{book ? "Save changes" : "Add book"}</button>
      </form>
    </Modal>
  );
}

function IssueModal({ books, students, issuedBy, onClose, onSaved }: {
  books: Book[]; students: Profile[]; issuedBy: string; onClose: () => void; onSaved: () => void;
}) {
  const [bookId, setBookId] = useState("");
  const [studentId, setStudentId] = useState("");
  const [due, setDue] = useState("");
  const [err, setErr] = useState("");

  async function save(e: FormEvent) {
    e.preventDefault(); setErr("");
    const { error } = await supabase.from("book_loans").insert({
      book_id: bookId, student_id: studentId, issued_by: issuedBy, due_date: due || null,
    });
    if (error) { setErr(error.message); return; }
    onSaved();
  }

  return (
    <Modal title="Issue a book" onClose={onClose}>
      <form onSubmit={save}>
        <label>Book</label>
        <select required value={bookId} onChange={(e) => setBookId(e.target.value)}>
          <option value="" disabled>Select a book…</option>
          {books.map((b) => <option key={b.id} value={b.id}>{b.title}{b.author ? ` · ${b.author}` : ""}</option>)}
        </select>
        <label>Student</label>
        <select required value={studentId} onChange={(e) => setStudentId(e.target.value)}>
          <option value="" disabled>Select a student…</option>
          {students.map((s) => <option key={s.id} value={s.id}>{s.full_name} · {fmtRoll(s.roll_no, s.roll_year) || s.email}</option>)}
        </select>
        <label>Return by (optional)</label>
        <input type="date" value={due} onChange={(e) => setDue(e.target.value)} />
        {err && <div className="form-error">{err}</div>}
        <button className="btn-gold">Issue book</button>
      </form>
    </Modal>
  );
}
