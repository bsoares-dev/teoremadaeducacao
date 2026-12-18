import { adminRoute, input } from "@/lib/admin-products";
import { examAdmin, examDbError, examColumns } from "@/lib/admin-exams";
import { examSchema, statsByExam, emptyStats } from "@/lib/exams-contract";
import { pagination } from "@/lib/schemas";
import { privateJson } from "@/lib/http";

export async function GET(request: Request) {
  return adminRoute(async () => {
    const { db, actor } = await examAdmin();
    const params = new URL(request.url).searchParams;
    const { page, size, from, to } = pagination(params.get("page"));
    const query = db.from("exams").select(examColumns, { count: "exact" });
    const listing = params.get("archived") === "1" ? query : query.neq("state", "ARCHIVED");
    const [list, stats] = await Promise.all([
      listing.order("created_at", { ascending: false }).order("id").range(from, to),
      db.rpc("teorema_exam_unlock_stats", { p_actor_id: actor }),
    ]);
    examDbError(list.error); examDbError(stats.error);
    const counters = statsByExam(stats.data);
    const items = (list.data || []).map(exam => ({ ...exam, stats: counters.get(exam.id) || emptyStats }));
    return privateJson({ items, total: list.count || 0, page, size });
  });
}

export async function POST(request: Request) {
  return adminRoute(async () => {
    const { db, actor } = await examAdmin();
    const v = examSchema.parse(await input(request));
    const { data, error } = await db.rpc("teorema_save_exam", { p_actor_id: actor, p_exam_id: v.id, p_revision: v.revision,
      p_slug: v.slug, p_title: v.title, p_description: v.description, p_subject: v.subject,
      p_grade: v.grade || null, p_exam_year: v.examYear, p_board: v.board || null });
    examDbError(error);
    return privateJson({ exam: data });
  });
}
