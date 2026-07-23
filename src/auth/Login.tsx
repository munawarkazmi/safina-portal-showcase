import { FormEvent, useState } from "react";
import { supabase, configured } from "../lib/supabase";
import { Crest } from "../components/ui";

export default function Login() {
  const [mode, setMode] = useState<"signin" | "activate">("signin");
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [stage, setStage] = useState<"email" | "code">("email");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  async function sendCode(e: FormEvent) {
    e.preventDefault();
    setErr(""); setBusy(true);
    const { error } = await supabase.auth.signInWithOtp({
      email: email.trim().toLowerCase(),
      options: { shouldCreateUser: true },
    });
    setBusy(false);
    if (error) { setErr(error.message); return; }
    setStage("code");
  }

  async function verify(e: FormEvent) {
    e.preventDefault();
    setErr(""); setBusy(true);
    const { error } = await supabase.auth.verifyOtp({
      email: email.trim().toLowerCase(),
      token: code.trim(),
      type: "email",
    });
    setBusy(false);
    if (error) setErr("That code did not work. Check it and try again, or request a new one.");
  }

  return (
    <div className="login-wrap">
      <div className="login-card">
        <div className="login-brand"><Crest width={168} /></div>
        <h1>Safina Portal</h1>

        {stage === "email" && (
          <div className="login-tabs">
            <button type="button" className={mode === "signin" ? "tab-on" : ""} onClick={() => { setMode("signin"); setErr(""); }}>
              Sign in
            </button>
            <button type="button" className={mode === "activate" ? "tab-on" : ""} onClick={() => { setMode("activate"); setErr(""); }}>
              First time here?
            </button>
          </div>
        )}

        {stage === "email" ? (
          <>
            <p className="login-sub">
              {mode === "signin"
                ? "Welcome back. Enter your registered email and we will send you a sign-in code."
                : "Activate your account. Use the email address your family gave the institute's office. If it is registered, your account opens automatically with the right classes."}
            </p>
            {!configured && (
              <div className="notice">The portal is not connected to its database yet. This is a preview build.</div>
            )}
            <form onSubmit={sendCode}>
              <label htmlFor="lg-email">Email address</label>
              <input id="lg-email" type="email" required placeholder="you@example.com"
                value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" />
              <button className="btn-gold" disabled={busy || !configured}>
                {busy ? "Sending…" : mode === "signin" ? "Send sign-in code" : "Send activation code"}
              </button>
            </form>
            {mode === "activate" && (
              <p className="login-foot">Not registered yet? Contact the office on WhatsApp: +92 305 2721905</p>
            )}
          </>
        ) : (
          <form onSubmit={verify}>
            <p className="login-hint">We sent a sign-in code to <b>{email}</b>. Enter it below.</p>
            <label htmlFor="lg-code">Sign-in code</label>
            <input id="lg-code" inputMode="numeric" required placeholder="12345678" maxLength={10}
              value={code} onChange={(e) => setCode(e.target.value)} />
            <button className="btn-gold" disabled={busy}>{busy ? "Checking…" : "Continue"}</button>
            <button type="button" className="btn-plain" onClick={() => { setStage("email"); setCode(""); setErr(""); }}>
              Use a different email
            </button>
          </form>
        )}
        {err && <div className="form-error">{err}</div>}
      </div>
    </div>
  );
}
