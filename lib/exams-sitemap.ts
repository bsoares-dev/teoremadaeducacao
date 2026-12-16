import "server-only";
import { createClient } from "@supabase/supabase-js";
import type { MetadataRoute } from "next";
import { SITE_URL, searchIndexingEnabled } from "./seo";
import { examsEnabled } from "./exams-contract";

type Env = Readonly<{ NODE_ENV?: string; VERCEL_ENV?: string; TEOREMA_EXAMS_ENABLED?: string; NEXT_PUBLIC_SUPABASE_URL?: string; NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY?: string }>;

// /provas and each published exam, only where the module is on and indexing is allowed.
// Reads with the public key (RLS: published rows, public columns); no cookies, no credentials.
export async function examsSitemap(env: Env = process.env): Promise<MetadataRoute.Sitemap> {
  if (!searchIndexingEnabled(env) || !examsEnabled(env)) return [];
  const entries: MetadataRoute.Sitemap = [{ url: new URL("/provas", SITE_URL).href }];
  if (!env.NEXT_PUBLIC_SUPABASE_URL || !env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY) return entries;
  try {
    const client = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY, { auth: { persistSession: false } });
    const { data } = await client.from("exams").select("slug,updated_at").order("published_at", { ascending: false }).limit(1000);
    for (const row of (data || []) as { slug: string; updated_at: string }[]) {
      if (/^[a-z0-9]+(-[a-z0-9]+)*$/.test(row.slug)) entries.push({ url: new URL(`/provas/${row.slug}`, SITE_URL).href, lastModified: row.updated_at });
    }
  } catch { /* The sitemap keeps the static pages if the catalog is unreachable. */ }
  return entries;
}
