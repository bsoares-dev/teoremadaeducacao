import { adminRoute, input } from "@/lib/admin-products";
import { examAdmin, examDbError, checkExamBuckets } from "@/lib/admin-exams";
import { examStagingKey } from "@/lib/exams-contract";
import { uuid, uploadSchema, STAGING_BUCKET } from "@/lib/uploads";
import { privateJson } from "@/lib/http";
import { consumeRequest } from "@/lib/request-limits";

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return adminRoute(async () => {
    const { db, actor } = await examAdmin();
    const id = uuid.parse((await params).id);
    const v = uploadSchema.parse(await input(request));
    // Admin uploads share the existing PRODUCT_UPLOAD budget (30 per 15 minutes).
    await consumeRequest(db, actor, "PRODUCT_UPLOAD");
    await checkExamBuckets(db);
    const { data, error } = await db.rpc("teorema_reserve_exam_upload", { p_actor_id: actor, p_exam_id: id, p_upload_id: v.id,
      p_kind: v.kind, p_name: v.name, p_size: v.size, p_mime: v.mime });
    examDbError(error);
    const path = examStagingKey(data);
    const signed = await db.storage.from(STAGING_BUCKET).createSignedUploadUrl(path, { upsert: false });
    if (signed.error || !signed.data) return privateJson({ error: "Não foi possível autorizar o envio. A reserva está preservada; tente novamente com o mesmo arquivo." }, 503);
    return privateJson({ uploadId: v.id, uploadUrl: signed.data.signedUrl });
  });
}
