import { adminRoute } from "@/lib/admin-products";
import { examAdmin, examDetail } from "@/lib/admin-exams";
import { uuid } from "@/lib/uploads";
import { privateJson } from "@/lib/http";

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  return adminRoute(async () => {
    const { db } = await examAdmin();
    const id = uuid.parse((await params).id);
    return privateJson(await examDetail(db, id));
  });
}
