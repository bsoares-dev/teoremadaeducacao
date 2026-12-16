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
