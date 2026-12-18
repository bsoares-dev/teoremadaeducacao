import "server-only";
import { z } from "zod";
import { getAuth } from "./auth";
import { getSupabaseAdmin } from "./supabaseAdmin";
import { privateJson } from "./http";
import { requestLimitResponse } from "./request-limits";
import { createClient } from "@/utils/supabase/server";
import { examsEnabled, publicExamCover, EXAMS_PAGE_SIZE, type ExamFilters } from "./exams-contract";

export type PublicExam = { id: string; slug: string; title: string; description: string; subject: string; grade: string | null;
  exam_year: number | null; board: string | null; cover_url: string | null; published_at: string | null };
// Columns granted to anon/authenticated by the migration; RLS already limits rows to PUBLISHED.
const publicColumns = "id,slug,title,description,subject,grade,exam_year,board,cover_url,published_at";

function withCover(exam: PublicExam): PublicExam {
  return { ...exam, cover_url: publicExamCover(exam.cover_url, process.env.NEXT_PUBLIC_SUPABASE_URL) };
}

export async function listPublishedExams(filters: ExamFilters, page: number) {
  const client = await createClient();
  let query = client.from("exams").select(publicColumns, { count: "exact" });
  if (filters.disciplina) query = query.eq("subject", filters.disciplina);
  if (filters.serie) query = query.eq("grade", filters.serie);
  if (filters.banca) query = query.eq("board", filters.banca);
  if (filters.ano) query = query.eq("exam_year", Number(filters.ano));
  const from = (page - 1) * EXAMS_PAGE_SIZE;
  const result = await query.order("published_at", { ascending: false }).order("id").range(from, from + EXAMS_PAGE_SIZE - 1);
  if (result.error) throw new Error("Provas indisponíveis.");
  return { items: ((result.data || []) as PublicExam[]).map(withCover), total: result.count || 0 };
}

// Distinct values for the filter selects, from published exams only.
export async function examFilterOptions() {
  const client = await createClient();
  const { data, error } = await client.from("exams").select("subject,grade,board,exam_year").limit(1000);
  if (error) return { subjects: [], grades: [], boards: [], years: [] };
  const rows = (data || []) as Pick<PublicExam, "subject" | "grade" | "board" | "exam_year">[];
  const sorted = (values: (string | null)[]) => [...new Set(values.filter((v): v is string => Boolean(v)))].sort((a, b) => a.localeCompare(b, "pt-BR"));
  return { subjects: sorted(rows.map(r => r.subject)), grades: sorted(rows.map(r => r.grade)), boards: sorted(rows.map(r => r.board)),
    years: [...new Set(rows.map(r => r.exam_year).filter((v): v is number => typeof v === "number"))].sort((a, b) => b - a).map(String) };
}

export async function getPublishedExam(slug: string) {
  if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(slug) || slug.length > 120) return null;
  const client = await createClient();
  const { data, error } = await client.from("exams").select(publicColumns).eq("slug", slug).maybeSingle();
  if (error) throw new Error("Prova indisponível.");
  return data ? withCover(data as PublicExam) : null;
}

export class ExamUnlockError extends Error {
  constructor(message: string, public status: number) { super(message); }
}
export async function examStudentAuth() {
  if (!examsEnabled(process.env)) throw new ExamUnlockError("Provas temporariamente indisponíveis.", 404);
  const { user } = await getAuth();
  if (!user) throw new ExamUnlockError("Entre na sua conta para baixar a prova.", 401);
  if (!user.email_confirmed_at || user.is_anonymous) throw new ExamUnlockError("Confirme seu e-mail antes de baixar provas.", 403);
  return { user, db: getSupabaseAdmin() };
}
export async function examRoute(run: () => Promise<Response>) {
  try { return await run(); }
  catch (cause) {
    const limited = requestLimitResponse(cause); if (limited) return limited;
    if (cause instanceof z.ZodError) return privateJson({ error: "Dados da solicitação inválidos." }, 400);
    if (cause instanceof ExamUnlockError) return privateJson({ error: cause.message }, cause.status);
    return privateJson({ error: "Não foi possível liberar o download agora. Tente novamente." }, 503);
  }
}
