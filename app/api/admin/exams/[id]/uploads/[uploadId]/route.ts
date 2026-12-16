import { createHash } from "node:crypto";
import { z } from "zod";
import { adminRoute, input, storageBytes, AdminError } from "@/lib/admin-products";
import { examAdmin, examDbError, checkExamBuckets, examDetail } from "@/lib/admin-exams";
import { examStagingKey, examFinalKey, examFinalBucket, type ExamUploadRecord } from "@/lib/exams-contract";
import { uuid, PDF_LIMIT, COVER_LIMIT, STAGING_BUCKET } from "@/lib/uploads";
import { validatePdf, validateCover, PdfValidationError, PdfProcessingError } from "@/lib/file-validation";
import { privateJson } from "@/lib/http";

export const runtime = "nodejs";
export const maxDuration = 60;
const actionSchema = z.object({ action: z.enum(["finalize", "cancel"]) }).strict();

export async function POST(request: Request, { params }: { params: Promise<{ id: string; uploadId: string }> }) {
  return adminRoute(async () => {
    const { db, actor } = await examAdmin();
    const paramsValue = await params;
    const id = uuid.parse(paramsValue.id), uploadId = uuid.parse(paramsValue.uploadId);
    const { action } = actionSchema.parse(await input(request));
    const { data, error } = await db.from("exam_uploads").select("id,exam_id,kind,expected_size,mime_type,state,created_at")
      .eq("id", uploadId).eq("exam_id", id).single();
    if (error?.code === "PGRST116") throw new AdminError("Envio não encontrado.", 404);
    examDbError(error);
    const upload = data as ExamUploadRecord;
    if (upload.state === "VALIDATED") return privateJson(await examDetail(db, id));
    if (action === "cancel") {
      const rejected = await db.rpc("teorema_reject_exam_upload", { p_actor_id: actor, p_upload_id: uploadId, p_reason: "Envio cancelado pelo administrador." });
      examDbError(rejected.error); return privateJson({ canceled: true });
    }
    if (upload.state !== "UPLOADING") throw new AdminError("Envio rejeitado. Escolha um novo arquivo.", 409);
    await checkExamBuckets(db);
    const limit = upload.kind === "PDF" ? PDF_LIMIT : COVER_LIMIT;
    const bytes = await storageBytes(db, STAGING_BUCKET, examStagingKey(upload), limit);
    let validated: Uint8Array, pages: number | null = null;
    try {
      if (bytes.length !== Number(upload.expected_size)) throw new PdfValidationError("O arquivo chegou incompleto. Selecione o arquivo novamente e reenvie.", "FILE_SIZE_MISMATCH");
      if (upload.kind === "PDF") { pages = (await validatePdf(bytes)).pages; validated = bytes; }
      else validated = await validateCover(bytes, upload.mime_type);
    } catch (error) {
      // A worker outage is not evidence of a bad PDF: keep the reservation so it can be finished later.
      if (upload.kind === "PDF" && !(error instanceof PdfValidationError)) throw new AdminError(new PdfProcessingError().message, 503);
      const reason = upload.kind === "PDF" && error instanceof PdfValidationError ? error.message
        : "Capa rejeitada. Use JPEG, PNG ou WebP estático de até 5 MiB e 24 megapixels.";
      const rejected = await db.rpc("teorema_reject_exam_upload", { p_actor_id: actor, p_upload_id: uploadId, p_reason: reason });
      examDbError(rejected.error);
      throw new AdminError(reason, 422);
    }
    const sha256 = createHash("sha256").update(validated).digest("hex");
    const bucket = examFinalBucket(upload.kind), key = examFinalKey(upload);
    const saved = await db.storage.from(bucket).upload(key, validated, { contentType: upload.kind === "PDF" ? "application/pdf" : "image/webp",
      upsert: false, cacheControl: upload.kind === "PDF" ? "0" : "31536000" });
    if (saved.error) {
      // A concurrent finalization may already have stored identical bytes; never overwrite.
      const existing = await storageBytes(db, bucket, key, limit);
      if (createHash("sha256").update(existing).digest("hex") !== sha256) throw new AdminError("Conflito no arquivo definitivo. Envio bloqueado; nenhuma versão foi sobrescrita.", 409);
    }
    const coverUrl = upload.kind === "COVER" ? db.storage.from(bucket).getPublicUrl(key).data.publicUrl : null;
    const finished = await db.rpc("teorema_finish_exam_upload", { p_actor_id: actor, p_upload_id: uploadId, p_sha256: sha256,
      p_pages: pages, p_cover_url: coverUrl });
    examDbError(finished.error);
    return privateJson(await examDetail(db, id));
  });
}
