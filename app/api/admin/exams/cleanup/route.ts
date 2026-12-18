import { z } from "zod";
import { adminRoute, input, AdminError } from "@/lib/admin-products";
import { examAdmin, examDbError } from "@/lib/admin-exams";
import { examStagingKey, examFinalKey, examFinalBucket, type ExamUploadRecord } from "@/lib/exams-contract";
import { STAGING_BUCKET } from "@/lib/uploads";
import { privateJson } from "@/lib/http";

// Same policy as products: after 48h remove staging bytes and rejected finals only.
// Validated PDFs and covers, current or historical, are never deleted here.
export async function POST(request: Request) {
  return adminRoute(async () => {
    const { db, actor } = await examAdmin();
    z.object({ confirm: z.literal(true) }).strict().parse(await input(request));
    const cutoff = new Date(Date.now() - 48 * 60 * 60 * 1000).toISOString();
    const { data, error } = await db.from("exam_uploads").select("id,exam_id,kind,state,created_at")
      .is("cleaned_at", null).lt("created_at", cutoff).order("created_at").limit(20);
    examDbError(error);
    let cleaned = 0;
    for (const item of data || []) {
      const upload = item as ExamUploadRecord;
      if (upload.state === "UPLOADING") {
        const rejected = await db.rpc("teorema_reject_exam_upload", { p_actor_id: actor, p_upload_id: upload.id, p_reason: "Envio expirado após 48 horas, sem finalização." });
        examDbError(rejected.error); upload.state = "REJECTED";
      }
      const staged = await db.storage.from(STAGING_BUCKET).remove([examStagingKey(upload)]);
      if (staged.error) throw new AdminError("Limpeza parcial. Histórico preservado; tente novamente.", 503);
      if (upload.state === "REJECTED") {
        const removed = await db.storage.from(examFinalBucket(upload.kind)).remove([examFinalKey(upload)]);
        if (removed.error) throw new AdminError("Limpeza parcial. Histórico preservado; tente novamente.", 503);
      }
      const marked = await db.from("exam_uploads").update({ cleaned_at: new Date().toISOString() }).eq("id", upload.id);
      examDbError(marked.error); cleaned++;
    }
    return privateJson({ cleaned, message: `${cleaned} envio(s) expirado(s) limpo(s). Apenas temporários e arquivos rejeitados foram removidos; PDFs e capas validados foram preservados.` });
  });
}
