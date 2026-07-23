import { supabase } from "./supabase";

// The photos bucket is private; we hand out short-lived signed URLs.
// Cached per path so lists of people don't re-sign on every render.
const cache = new Map<string, { url: string; until: number }>();

export async function photoUrl(path: string | null | undefined): Promise<string | null> {
  if (!path) return null;
  const hit = cache.get(path);
  if (hit && hit.until > Date.now()) return hit.url;
  const { data, error } = await supabase.storage.from("photos").createSignedUrl(path, 3600);
  if (error || !data?.signedUrl) return null;
  cache.set(path, { url: data.signedUrl, until: Date.now() + 3300 * 1000 });
  return data.signedUrl;
}

export async function uploadPhoto(file: File, keyHint: string): Promise<string> {
  if (file.size > 5 * 1024 * 1024) throw new Error("Photo must be under 5 MB.");
  const ext = (file.name.split(".").pop() || "jpg").toLowerCase();
  const path = `${keyHint}/${Date.now()}.${ext}`;
  const { error } = await supabase.storage.from("photos").upload(path, file, { upsert: true });
  if (error) throw new Error(error.message);
  cache.delete(path);
  return path;
}
