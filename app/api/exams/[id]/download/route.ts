import { examRoute, examStudentAuth, ExamUnlockError } from "@/lib/exams-public";
import { unlockCompleteSchema, unlockCompleteResult, unlockErrorFor, DOWNLOAD_URL_SECONDS } from "@/lib/exams-contract";
import { uuid } from "@/lib/uploads";
import { privateJson, readJson } from "@/lib/http";
import { consumeRequest } from "@/lib/request-limits";

// Closes the ad session once and returns a private signed URL that expires in 60 seconds.
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return examRoute(async () => {
    const { user, db } = await examStudentAuth();
    const examId = uuid.parse((await params).id);
    let raw;
    try { raw = await readJson(request); } catch { throw new ExamUnlockError("Formato ou origem da requisição inválida.", 400); }
    const { nonce, outcome } = unlockCompleteSchema.parse(raw);
    await consumeRequest(db, user.id, "EXAM_DOWNLOAD");
    const { data, error } = await db.rpc("teorema_complete_exam_unlock", { p_user_id: user.id, p_exam_id: examId, p_nonce: nonce, p_outcome: outcome });
    const failure = unlockErrorFor(error);
    if (failure) throw new ExamUnlockError(failure.message, failure.status);
    const file = unlockCompleteResult.parse(data);
    const signed = await db.storage.from(file.bucket).createSignedUrl(file.objectKey, DOWNLOAD_URL_SECONDS, { download: file.fileName });
    if (signed.error || !signed.data?.signedUrl) throw new ExamUnlockError("O download foi liberado, mas o link não pôde ser gerado. Assista a outro anúncio para tentar de novo.", 503);
    return privateJson({ url: signed.data.signedUrl, fileName: file.fileName, expiresInSeconds: DOWNLOAD_URL_SECONDS });
  });
}
