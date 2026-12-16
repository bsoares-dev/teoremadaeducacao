import "server-only";
import { adminAccess } from "./auth";
import { getSupabaseAdmin } from "./supabaseAdmin";
import { AdminError } from "./admin-products";
import { PDF_LIMIT, COVER_LIMIT, STAGING_BUCKET } from "./uploads";
import { EXAM_BUCKET, examsEnabled } from "./exams-contract";

export const examColumns = "id,slug,title,description,subject,grade,exam_year,board,state,cover_url,revision,created_at,updated_at,published_at";
type Db = ReturnType<typeof getSupabaseAdmin>;

// Messages are written for the admin screen; database details never leave the server.
export function examDbError(error: { code?: string; message?: string } | null) {
  if (!error) return;
  if (error.code === "42501") throw new AdminError("Acesso administrativo não autorizado.", 403);
  if (error.code === "40001") throw new AdminError("A prova mudou em outra operação. Atualize a lista antes de continuar.", 409);
  if (error.code === "P0002") throw new AdminError("Registro não encontrado.", 404);
  if (error.code === "23505") throw new AdminError("Já existe uma prova com esse endereço. Escolha outro.", 409);
  if (error.message?.includes("Published address cannot change")) throw new AdminError("O endereço não pode mudar depois da primeira publicação.", 409);
  if (error.message?.includes("Validated PDF required")) throw new AdminError("Envie um PDF válido antes de publicar.", 409);
  if (["23514", "22023"].includes(error.code || "")) throw new AdminError("Operação indisponível. Confira o estado da prova, o PDF validado e os envios pendentes.", 409);
  throw new AdminError("Não foi possível concluir. Atualize a lista antes de tentar novamente.", 503);
}

export async function examAdmin() {
  const access = await adminAccess();
  if (!access.user) throw new AdminError("Sessão encerrada.", 401);
  if (!access.allowed) throw new AdminError("Acesso negado.", 403);
  if (!examsEnabled(process.env)) throw new AdminError("Gestão de provas desativada neste ambiente.", 503);
  const db = getSupabaseAdmin();
  const { error } = await db.rpc("teorema_admin_check", { p_actor_id: access.user.id });
  examDbError(error);
  return { db, actor: access.user.id };
}

export async function examDetail(db: Db, id: string) {
  const [exam, files, uploads] = await Promise.all([
    db.from("exams").select(examColumns).eq("id", id).single(),
    db.from("exam_files").select("id,version,size_bytes,pages,validation_status,is_current,created_at,validated_at").eq("exam_id", id).order("version", { ascending: false }).limit(100),
    db.from("exam_uploads").select("id,kind,state,original_name,rejection_reason,created_at").eq("exam_id", id).order("created_at", { ascending: false }).limit(20),
  ]);
  if (exam.error?.code === "PGRST116") throw new AdminError("Prova não encontrada.", 404);
  examDbError(exam.error); examDbError(files.error); examDbError(uploads.error);
  return { exam: exam.data, files: files.data || [], uploads: uploads.data || [] };
}

// Refuse uploads unless every bucket involved still has the audited configuration.
export async function checkExamBuckets(db: Db) {
  const images = ["image/jpeg", "image/png", "image/webp"];
  const specs = [{ id: STAGING_BUCKET, public: false, limit: PDF_LIMIT, mime: ["application/pdf", ...images] },
    { id: EXAM_BUCKET, public: false, limit: PDF_LIMIT, mime: ["application/pdf"] },
    { id: "teorema-covers", public: true, limit: COVER_LIMIT, mime: ["image/webp"] }];
  await Promise.all(specs.map(async spec => {
    const { data, error } = await db.storage.getBucket(spec.id);
    if (error || !data || data.public !== spec.public || Number(data.file_size_limit) !== spec.limit
      || !data.allowed_mime_types || [...data.allowed_mime_types].sort().join() !== [...spec.mime].sort().join()) {
      throw new AdminError("Storage ainda não provisionado ou configuração insegura. Envio bloqueado.", 503);
    }
  }));
}
