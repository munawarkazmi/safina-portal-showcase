import { createClient, SupabaseClient } from "@supabase/supabase-js";

const url = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const key = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;

export const configured =
  !!url && !!key && url.startsWith("https://") && !key.includes("PASTE");

export const supabase: SupabaseClient = configured
  ? createClient(url!, key!)
  : (new Proxy({}, {
      get() {
        throw new Error("Supabase is not configured yet. Fill in .env.local.");
      },
    }) as SupabaseClient);
