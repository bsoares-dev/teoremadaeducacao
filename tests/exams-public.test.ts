import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import type { PGlite } from "@electric-sql/pglite";
import { parseExamFilters, examsHref, publicExamCover, unlockErrorFor, unlockStartResult, unlockCompleteResult, unlockCompleteSchema } from "../lib/exams-contract";
import { remainingWait } from "../lib/rewarded-ad";
import { cartDatabase } from "../scripts/fixtures/cart-database.mjs";

const PROJECT = "https://abc.supabase.co";

test("URL filters keep only valid values and links keep only filters in use", () => {
  assert.deepEqual(parseExamFilters({ disciplina: "Matemática", ano: "2024", page: "2", outro: "x" }),
    { disciplina: "Matemática", serie: undefined, banca: undefined, ano: "2024", page: "2" });
  assert.equal(parseExamFilters({ ano: "24" }).ano, undefined);
  assert.equal(parseExamFilters({ disciplina: ["História", "Geografia"] }).disciplina, "História");
  assert.equal(parseExamFilters({ disciplina: "  " }).disciplina, undefined);
  assert.equal(parseExamFilters({ disciplina: "x".repeat(81) }).disciplina, undefined);
  assert.equal(examsHref({}), "/provas");
  assert.equal(examsHref({ disciplina: "Língua Portuguesa", ano: "2023" }, 3), "/provas?disciplina=L%C3%ADngua+Portuguesa&ano=2023&page=3");
  assert.equal(examsHref({ banca: "INEP" }, 1), "/provas?banca=INEP");
});

test("only covers stored by the admin flow are rendered", () => {
  const exam = randomUUID(), upload = randomUUID();
  const good = `${PROJECT}/storage/v1/object/public/teorema-covers/exams/${exam}/${upload}.webp`;
  assert.equal(publicExamCover(good, PROJECT), good);
  for (const bad of [`${PROJECT}/storage/v1/object/public/teorema-covers/products/${exam}/${upload}.webp`, `${good}?x=1`,
    `https://evil.example/storage/v1/object/public/teorema-covers/exams/${exam}/${upload}.webp`, `http://abc.supabase.co/storage/v1/object/public/teorema-covers/exams/${exam}/${upload}.webp`,
    `${PROJECT}/storage/v1/object/public/teorema-provas/exams/${exam}/${upload}.pdf`, "not a url"]) {
    assert.equal(publicExamCover(bad, PROJECT), null, bad);
  }
  assert.equal(publicExamCover(good, undefined), null);
});

test("the browser never completes before the server's minimum wait", () => {
  assert.equal(remainingWait(1000, 5, 1000), 5250);
  assert.equal(remainingWait(1000, 5, 4000), 2250);
  assert.equal(remainingWait(1000, 5, 99999), 0);
  assert.equal(unlockCompleteSchema.safeParse({ nonce: randomUUID(), outcome: "CLOSED" }).success, false);
  assert.equal(unlockCompleteSchema.safeParse({ nonce: randomUUID(), outcome: "NO_FILL", userId: randomUUID() }).success, false);
});

async function backdate(db: PGlite, nonce: string, seconds: number) {
  await db.exec("alter table teorema_private.exam_unlocks disable trigger exam_unlock_guard");
  await db.query("update teorema_private.exam_unlocks set started_at=started_at-make_interval(secs=>$2),expires_at=expires_at-make_interval(secs=>$2) where id=$1", [nonce, seconds]);
  await db.exec("alter table teorema_private.exam_unlocks enable trigger exam_unlock_guard");
}

test("API contracts match the real RPC output and every RPC failure maps to a student message", async () => {
  const { db, users, service } = await cartDatabase();
  const admin = users[0].id, student = users[1].id, exam = randomUUID(), upload = randomUUID();
  const call = async (sql: string, params: unknown[]) => service(async tx => (await tx.query<{ v: unknown }>(`select ${sql} as v`, params)).rows[0].v);
  const failure = async (sql: string, params: unknown[]) => {
    try { await call(sql, params); } catch (error) { return unlockErrorFor(error as { code?: string; message?: string }); }
    throw new Error("expected failure");
  };
  try {
    await call("teorema_save_exam($1,$2,0,'prova-contrato','Prova contrato','','Matemática',null,null,null)", [admin, exam]);
    await call("teorema_reserve_exam_upload($1,$2,$3,'PDF','p.pdf',10,'application/pdf')", [admin, exam, upload]);
    await db.query("insert into storage.objects(bucket_id,name) values('teorema-provas',$1)", [`exams/${exam}/${upload}.pdf`]);
    await call("teorema_finish_exam_upload($1,$2,$3,2,null)", [admin, upload, "c".repeat(64)]);
    assert.equal((await failure("teorema_start_exam_unlock($1,$2)", [student, exam]))?.status, 404);
    await call("teorema_set_exam_state($1,$2,'PUBLISHED',2,$3)", [admin, exam, randomUUID()]);

    const opened = unlockStartResult.parse(await call("teorema_start_exam_unlock($1,$2)", [student, exam]));
    assert.equal(opened.minSeconds, 5);
    assert.deepEqual(await failure("teorema_complete_exam_unlock($1,$2,$3,'GRANTED')", [student, exam, opened.nonce]),
      { status: 409, message: "Aguarde o anúncio terminar antes de baixar." });
    await backdate(db, opened.nonce, 6);
    assert.equal((await failure("teorema_complete_exam_unlock($1,$2,$3,'GRANTED')", [users[2].id, exam, opened.nonce]))?.status, 404);
    const file = unlockCompleteResult.parse(await call("teorema_complete_exam_unlock($1,$2,$3,'GRANTED')", [student, exam, opened.nonce]));
    assert.equal(file.fileName, "prova-contrato.pdf");
    assert.equal(file.objectKey, `exams/${exam}/${upload}.pdf`);
    assert.equal((await failure("teorema_complete_exam_unlock($1,$2,$3,'GRANTED')", [student, exam, opened.nonce]))?.status, 409);
    const late = unlockStartResult.parse(await call("teorema_start_exam_unlock($1,$2)", [student, exam]));
    await backdate(db, late.nonce, 700);
    assert.match((await failure("teorema_complete_exam_unlock($1,$2,$3,'NO_FILL')", [student, exam, late.nonce]))?.message || "", /expirou/);
    assert.equal((await failure("teorema_start_exam_unlock($1,$2)", [randomUUID(), exam]))?.status, 403);
  } finally { await db.close(); }
  assert.equal(unlockErrorFor(null), null);
  assert.equal(unlockErrorFor({ code: "XX000", message: "boom: internal detail" })?.message.includes("internal"), false);
});

test("public exam routes authenticate, check origin, spend the exam budgets and call only unlock RPCs", async () => {
  for (const [file, budget, rpc] of [["app/api/exams/[id]/unlock/route.ts", "EXAM_UNLOCK", "teorema_start_exam_unlock"],
    ["app/api/exams/[id]/download/route.ts", "EXAM_DOWNLOAD", "teorema_complete_exam_unlock"]]) {
    const source = await readFile(file, "utf8");
    assert.match(source, /await examStudentAuth\(\)/, file);
    assert.match(source, /readJson\(request\)/, file);
    assert.match(source, new RegExp(`consumeRequest\\(db, user\\.id, "${budget}"\\)`), file);
    assert.deepEqual([...source.matchAll(/rpc\("([a-z_]+)"/g)].map(m => m[1]), [rpc], file);
    assert.doesNotMatch(source, /getSupabaseAdmin|p_user_id: [^u]/, file);
  }
  const download = await readFile("app/api/exams/[id]/download/route.ts", "utf8");
  assert.match(download, /createSignedUrl\(file\.objectKey, DOWNLOAD_URL_SECONDS/);
  // Pages read with the public key only; the service role never reaches a page or client component.
  for (const file of ["app/provas/page.tsx", "app/provas/[slug]/page.tsx", "app/provas/exam-download.tsx", "app/provas/exam-cover.tsx"]) {
    assert.doesNotMatch(await readFile(file, "utf8"), /supabaseAdmin|SERVICE_ROLE|getSupabaseAdmin/, file);
  }
  const proxy = await readFile("proxy.ts", "utf8");
  assert.match(proxy, /"\/provas\/:path\*"/);
});
