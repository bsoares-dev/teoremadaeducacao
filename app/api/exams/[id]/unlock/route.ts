import { examRoute, examStudentAuth, ExamUnlockError } from "@/lib/exams-public";
import { unlockStartSchema, unlockStartResult, unlockErrorFor } from "@/lib/exams-contract";
import { uuid } from "@/lib/uploads";
import { privateJson, readJson } from "@/lib/http";
import { consumeRequest } from "@/lib/request-limits";

// Opens a single-use ad session for this account and exam (valid 10 minutes).
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return examRoute(async () => {
    const { user, db } = await examStudentAuth();
    const examId = uuid.parse((await params).id);
    let raw;
    try { raw = await readJson(request); } catch { throw new ExamUnlockError("Formato ou origem da requisição inválida.", 400); }
    unlockStartSchema.parse(raw);
    await consumeRequest(db, user.id, "EXAM_UNLOCK");
    const { data, error } = await db.rpc("teorema_start_exam_unlock", { p_user_id: user.id, p_exam_id: examId });
    const failure = unlockErrorFor(error);
    if (failure) throw new ExamUnlockError(failure.message, failure.status);
    return privateJson(unlockStartResult.parse(data));
  });
}
