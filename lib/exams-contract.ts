import { z } from "zod";

// Shared by the admin UI and the server. No credentials or server-only imports here.
export const EXAM_BUCKET = "teorema-provas";
export const EXAM_STATES = ["DRAFT", "PUBLISHED", "UNPUBLISHED", "ARCHIVED"] as const;
export type ExamState = typeof EXAM_STATES[number];
export const examStateLabels: Record<ExamState, string> = { DRAFT: "Rascunho", PUBLISHED: "Publicada", UNPUBLISHED: "Despublicada", ARCHIVED: "Arquivada" };

const id = z.string().uuid();
const optionalText = (max: number, min = 1) => z.string().trim().max(max)
  .refine(v => v === "" || v.length >= min, `Use pelo menos ${min} caracteres ou deixe em branco.`).default("");

// Same limits as public.exams CHECK constraints; the database stays authoritative.
export const examSchema = z.object({
  id, revision: z.number().int().nonnegative(),
  slug: z.string().trim().toLowerCase().min(3, "O endereço precisa de pelo menos 3 caracteres.").max(120)
    .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, "Use só letras minúsculas sem acento, números e hífens no endereço."),
  title: z.string().trim().min(3, "Informe o título.").max(160),
  description: z.string().trim().max(2000).default(""),
  subject: z.string().trim().min(2, "Informe a disciplina.").max(60),
  grade: optionalText(60),
  board: optionalText(80, 2),
  examYear: z.union([z.literal(""), z.coerce.number().int().min(1950, "Ano inválido.").max(2100, "Ano inválido.")]).default("")
    .transform(v => v === "" ? null : v),
}).strict();
export type ExamInput = z.input<typeof examSchema>;

export const examStateSchema = z.object({
  state: z.enum(["PUBLISHED", "UNPUBLISHED", "ARCHIVED"]),
  revision: z.number().int().positive(), operationId: id,
}).strict();

// Suggests an address from the title: "Prova ENEM 2024 — 1º dia" → "prova-enem-2024-1o-dia".
export function slugify(value: string) {
  return value.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/º/g, "o").replace(/ª/g, "a")
    .toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 120).replace(/-+$/g, "");
}

export type ExamUploadRecord = { id: string; exam_id: string; kind: "PDF" | "COVER"; expected_size: number; mime_type: string;
  state: "UPLOADING" | "VALIDATED" | "REJECTED"; created_at: string };
export function examStagingKey(upload: Pick<ExamUploadRecord, "id" | "exam_id">) {
  return `incoming/exams/${upload.exam_id}/${upload.id}`;
}
// Must match the object keys enforced by the teorema_exams migration.
export function examFinalKey(upload: Pick<ExamUploadRecord, "id" | "exam_id" | "kind">) {
  return `exams/${upload.exam_id}/${upload.id}.${upload.kind === "PDF" ? "pdf" : "webp"}`;
}
export function examFinalBucket(kind: "PDF" | "COVER") {
  return kind === "PDF" ? EXAM_BUCKET : "teorema-covers";
}

export type ExamStats = { started: number; granted: number; noFill: number; downloads: number };
export const emptyStats: ExamStats = { started: 0, granted: 0, noFill: 0, downloads: 0 };
const statsRow = z.object({ examId: id, started: z.number().int(), granted: z.number().int(), noFill: z.number().int(), downloads: z.number().int() }).strict();
export function statsByExam(data: unknown) {
  const rows = z.array(statsRow).parse(data ?? []);
  return new Map(rows.map(({ examId, ...stats }) => [examId, stats]));
}

// Availability only; authorization stays in the RPCs. Production stays OFF until someone
// sets TEOREMA_EXAMS_ENABLED=true there. Preview/development are on unless explicitly "false".
export function examsEnabled(env: { TEOREMA_EXAMS_ENABLED?: string; VERCEL_ENV?: string; NODE_ENV?: string }) {
  const value = env.TEOREMA_EXAMS_ENABLED;
  if (value !== undefined && value !== "true" && value !== "false") return false;
  const environment = env.VERCEL_ENV ?? env.NODE_ENV;
  if (!["production", "preview", "development"].includes(environment || "")) return false;
  if (value === "false") return false;
  return value === "true" || environment !== "production";
}

// ---- Public page (/provas) ----
export const EXAMS_PAGE_SIZE = 12;
const filterText = z.string().trim().max(80).optional().transform(v => v || undefined);
// Filters come from the URL; unknown keys are ignored by the page, invalid values are dropped.
export const examFiltersSchema = z.object({
  disciplina: filterText, serie: filterText, banca: filterText,
  ano: z.string().regex(/^\d{4}$/).optional().catch(undefined),
  page: z.string().optional(),
});
export type ExamFilters = { disciplina?: string; serie?: string; banca?: string; ano?: string; page?: string };
export function parseExamFilters(raw: Record<string, string | string[] | undefined>): ExamFilters {
  const first = (v: string | string[] | undefined) => Array.isArray(v) ? v[0] : v;
  const parsed = examFiltersSchema.safeParse({ disciplina: first(raw.disciplina), serie: first(raw.serie), banca: first(raw.banca), ano: first(raw.ano), page: first(raw.page) });
  return parsed.success ? parsed.data : {};
}
// Builds /provas?... keeping only the filters in use; page 1 is implicit.
export function examsHref(filters: Omit<ExamFilters, "page">, page = 1) {
  const params = new URLSearchParams();
  for (const key of ["disciplina", "serie", "banca", "ano"] as const) if (filters[key]) params.set(key, String(filters[key]));
  if (page > 1) params.set("page", String(page));
  const query = params.toString();
  return query ? `/provas?${query}` : "/provas";
}
// Only covers stored by the admin flow are rendered; anything else falls back to the placeholder.
export function publicExamCover(value: string | null, projectUrl: string | undefined): string | null {
  if (!value || !projectUrl) return null;
  try {
    const url = new URL(value), project = new URL(projectUrl);
    return url.protocol === "https:" && url.origin === project.origin && !url.username && !url.password && !url.search && !url.hash &&
      /^\/storage\/v1\/object\/public\/teorema-covers\/exams\/[\da-f-]{36}\/[\da-f-]{36}\.webp$/.test(url.pathname) ? url.href : null;
  } catch { return null; }
}

// ---- Unlock flow ----
export const unlockStartSchema = z.object({}).strict();
export const unlockStartResult = z.object({ nonce: id, expiresAt: z.string(), minSeconds: z.number().int().min(0).max(60) }).strict();
export const AD_OUTCOMES = ["GRANTED", "NO_FILL"] as const;
export type AdOutcome = typeof AD_OUTCOMES[number];
export const unlockCompleteSchema = z.object({ nonce: id, outcome: z.enum(AD_OUTCOMES) }).strict();
export const unlockCompleteResult = z.object({ fileId: id, bucket: z.literal(EXAM_BUCKET), objectKey: z.string().regex(/^exams\/[\da-f-]{36}\/[\da-f-]{36}\.pdf$/),
  sha256: z.string().regex(/^[a-f0-9]{64}$/), sizeBytes: z.number().int().positive(), fileName: z.string().regex(/^[a-z0-9-]+\.pdf$/) }).strict();
export const DOWNLOAD_URL_SECONDS = 60;

// Maps RPC failures to what the student sees. Nothing internal is echoed.
export function unlockErrorFor(error: { code?: string; message?: string } | null): { status: number; message: string } | null {
  if (!error) return null;
  const message = error.message || "";
  if (message.includes("Confirmed account")) return { status: 403, message: "Confirme seu e-mail antes de baixar provas." };
  if (message.includes("Exam not available")) return { status: 404, message: "Esta prova não está mais disponível." };
  if (message.includes("Unlock not found")) return { status: 404, message: "Liberação não encontrada. Comece o download de novo." };
  if (message.includes("Unlock already used")) return { status: 409, message: "Este anúncio já liberou um download. Para baixar de novo, assista a outro anúncio." };
  if (message.includes("Unlock expired")) return { status: 409, message: "A liberação expirou. Comece o download de novo." };
  if (message.includes("Unlock too early")) return { status: 409, message: "Aguarde o anúncio terminar antes de baixar." };
  if (error.code === "22023") return { status: 400, message: "Dados da solicitação inválidos." };
  return { status: 503, message: "Não foi possível liberar o download agora. Tente novamente." };
}
