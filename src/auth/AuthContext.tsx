import { createContext, useContext, useEffect, useState, ReactNode } from "react";
import { Session } from "@supabase/supabase-js";
import { supabase, configured } from "../lib/supabase";
import { Profile } from "../lib/types";

interface AuthState {
  session: Session | null;
  profile: Profile | null;
  loading: boolean;
  signOut: () => Promise<void>;
  refreshProfile: () => Promise<void>;
}

const AuthContext = createContext<AuthState>({
  session: null, profile: null, loading: true,
  signOut: async () => {}, refreshProfile: async () => {},
});

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [loading, setLoading] = useState(true);

  async function loadProfile(s: Session | null) {
    if (!s) { setProfile(null); return; }
    let { data } = await supabase.from("profiles").select("*").eq("id", s.user.id).maybeSingle();
    // If this account has no role yet, check the invite list again: the office
    // may have added them after their first sign-in attempt.
    if (!data || (data as Profile).role === "pending") {
      try {
        const { data: claimed } = await supabase.rpc("claim_my_invite");
        if (claimed) {
          ({ data } = await supabase.from("profiles").select("*").eq("id", s.user.id).maybeSingle());
        }
      } catch { /* migration not applied yet; ignore */ }
    }
    setProfile((data as Profile) ?? null);
  }

  useEffect(() => {
    if (!configured) { setLoading(false); return; }
    supabase.auth.getSession().then(async ({ data }) => {
      setSession(data.session);
      await loadProfile(data.session);
      setLoading(false);
    });
    const { data: sub } = supabase.auth.onAuthStateChange(async (_e, s) => {
      setSession(s);
      await loadProfile(s);
      setLoading(false);
    });
    return () => sub.subscription.unsubscribe();
  }, []);

  return (
    <AuthContext.Provider value={{
      session, profile, loading,
      signOut: async () => { await supabase.auth.signOut(); },
      refreshProfile: async () => { await loadProfile(session); },
    }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  return useContext(AuthContext);
}
