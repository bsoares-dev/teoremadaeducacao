import { adminRoute, input } from "@/lib/admin-products";
import { examAdmin, examDbError } from "@/lib/admin-exams";
import { examStateSchema } from "@/lib/exams-contract";
import { uuid } from "@/lib/uploads";
import { privateJson } from "@/lib/http";

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return adminRoute(async () => {
    const { db, actor } = await examAdmin();
    const id = uuid.parse((await params).id);
    const v = examStateSchema.parse(await input(request));
    const { data, error } = await db.rpc("teorema_set_exam_state", { p_actor_id: actor, p_exam_id: id,
      p_state: v.state, p_revision: v.revision, p_operation_id: v.operationId });
    examDbError(error);
    return privateJson({ exam: data });
  });
}
