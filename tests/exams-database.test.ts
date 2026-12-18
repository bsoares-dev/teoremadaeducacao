import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { PGlite, Transaction } from "@electric-sql/pglite";
import { cartDatabase } from "../scripts/fixtures/cart-database.mjs";

type Service = <T>(callback: (tx: Transaction) => Promise<T>) => Promise<T>;
type Row = Record<string, unknown>;
const SHA = "b".repeat(64);
const COVER = "https://example.supabase.co/storage/v1/object/public/teorema-covers/exams/x.webp";

async function rpc(service: Service, sql: string, params: unknown[]) {
  return service(async tx => (await tx.query<{ value: Row }>(`select ${sql} as value`, params)).rows[0].value);
}

// Admin creates, uploads a validated private PDF and publishes. Returns the exam id and file id.
async function publishedExam(db: PGlite, service: Service, admin: string, slug = `prova-${randomUUID().slice(0, 8)}`) {
  const exam = randomUUID(), upload = randomUUID();
  await rpc(service, "teorema_save_exam($1,$2,0,$3,'Prova de Matemática','Simulado oficial.','Matemática','9º ano',2024,'Banca X')", [admin, exam, slug]);
  await rpc(service, "teorema_reserve_exam_upload($1,$2,$3,'PDF','prova.pdf',1000,'application/pdf')", [admin, exam, upload]);
  await db.query("insert into storage.objects(bucket_id,name) values('teorema-provas',$1)", [`exams/${exam}/${upload}.pdf`]);
  await rpc(service, "teorema_finish_exam_upload($1,$2,$3,4,null)", [admin, upload, SHA]);
  const saved = await service(async tx => (await tx.query<{ revision: number }>("select revision from exams where id=$1", [exam])).rows[0]);
  await rpc(service, "teorema_set_exam_state($1,$2,'PUBLISHED',$3,$4)", [admin, exam, saved.revision, randomUUID()]);
  return { exam, file: upload, slug };
}

async function backdate(db: PGlite, nonce: string, seconds: number) {
  await db.exec("alter table teorema_private.exam_unlocks disable trigger exam_unlock_guard");
  await db.query(`update teorema_private.exam_unlocks set started_at=started_at-make_interval(secs=>$2),
    expires_at=expires_at-make_interval(secs=>$2) where id=$1`, [nonce, seconds]);
  await db.exec("alter table teorema_private.exam_unlocks enable trigger exam_unlock_guard");
}

test("admin RPCs create, version, validate and publish exams with audit and optimistic revisions", async () => {
  const { db, users, service } = await cartDatabase();
  const admin = users[0].id, student = users[1].id;
  try {
    const exam = randomUUID();
    await assert.rejects(rpc(service, "teorema_save_exam($1,$2,0,'prova-1','Prova 1','', 'Matemática',null,null,null)", [student, exam]), /Administrator required/);
    await assert.rejects(rpc(service, "teorema_save_exam($1,$2,0,'Prova Inválida','Prova 1','','Matemática',null,null,null)", [admin, exam]), /Invalid exam input/);
    await assert.rejects(rpc(service, "teorema_save_exam($1,$2,0,'prova-1','Prova 1','','Matemática',null,1800,null)", [admin, exam]), /Invalid exam input/);
    const created = await rpc(service, "teorema_save_exam($1,$2,0,' Prova-ENEM-2024 ','  ENEM 2024  ','','Matemática','  ',2024,'')", [admin, exam]);
    assert.deepEqual([created.slug, created.title, created.grade, created.board, created.state, created.revision], ["prova-enem-2024", "ENEM 2024", null, null, "DRAFT", 1]);
    await assert.rejects(rpc(service, "teorema_save_exam($1,$2,1,'prova-enem-2024','ENEM 2024','','Matemática',null,2024,null)", [admin, randomUUID()]), /Exam not found/);
    await assert.rejects(rpc(service, "teorema_save_exam($1,$2,0,'prova-enem-2024','Outra','','Matemática',null,null,null)", [admin, randomUUID()]), /duplicate key|unique/);
    const updated = await rpc(service, "teorema_save_exam($1,$2,1,'prova-enem-2024','ENEM 2024 — 1º dia','','Matemática',null,2024,'INEP')", [admin, exam]);
    assert.equal(updated.revision, 2);
    // Same payload retried after a lost response is accepted without a second write; a stale edit is refused.
    assert.equal((await rpc(service, "teorema_save_exam($1,$2,1,'prova-enem-2024','ENEM 2024 — 1º dia','','Matemática',null,2024,'INEP')", [admin, exam])).revision, 2);
    await assert.rejects(rpc(service, "teorema_save_exam($1,$2,1,'prova-enem-2024','Outro título','','Matemática',null,2024,'INEP')", [admin, exam]), /Exam changed/);

    await assert.rejects(rpc(service, "teorema_set_exam_state($1,$2,'PUBLISHED',2,$3)", [admin, exam, randomUUID()]), /Validated PDF required/);
    const upload = randomUUID();
    await assert.rejects(rpc(service, "teorema_reserve_exam_upload($1,$2,$3,'PDF','x.pdf',30000000,'application/pdf')", [admin, exam, upload]), /check constraint/);
    await rpc(service, "teorema_reserve_exam_upload($1,$2,$3,'PDF','prova.pdf',1000,'application/pdf')", [admin, exam, upload]);
    await assert.rejects(rpc(service, "teorema_finish_exam_upload($1,$2,$3,4,null)", [admin, upload, SHA]), /Private final object missing/);
    await db.query("insert into storage.objects(bucket_id,name) values('teorema-provas',$1)", [`exams/${exam}/${upload}.pdf`]);
    await assert.rejects(rpc(service, "teorema_finish_exam_upload($1,$2,$3,0,null)", [admin, upload, SHA]), /Invalid page count/);
    const withFile = await rpc(service, "teorema_finish_exam_upload($1,$2,$3,4,null)", [admin, upload, SHA]);
    assert.equal(withFile.revision, 3);

    // Second PDF replaces the first; the old version stays as history.
    const second = randomUUID();
    await rpc(service, "teorema_reserve_exam_upload($1,$2,$3,'PDF','prova-v2.pdf',2000,'application/pdf')", [admin, exam, second]);
    await db.query("insert into storage.objects(bucket_id,name) values('teorema-provas',$1)", [`exams/${exam}/${second}.pdf`]);
    await rpc(service, "teorema_finish_exam_upload($1,$2,$3,5,null)", [admin, second, SHA]);
    const files = (await db.query<{ version: number; is_current: boolean }>("select version,is_current from exam_files where exam_id=$1 order by version", [exam])).rows;
    assert.deepEqual(files, [{ version: 1, is_current: false }, { version: 2, is_current: true }]);

    // Cover is optional, but when sent it must exist in the public cover bucket under the exam path.
    const cover = randomUUID();
    await rpc(service, "teorema_reserve_exam_upload($1,$2,$3,'COVER','capa.png',5000,'image/png')", [admin, exam, cover]);
    await assert.rejects(rpc(service, "teorema_finish_exam_upload($1,$2,$3,null,$4)", [admin, cover, SHA, COVER]), /Validated cover missing/);
    await db.query("insert into storage.buckets(id,name,public) values('teorema-covers','teorema-covers',true)");
    await db.query("insert into storage.objects(bucket_id,name) values('teorema-covers',$1)", [`exams/${exam}/${cover}.webp`]);
    const withCover = await rpc(service, "teorema_finish_exam_upload($1,$2,$3,null,$4)", [admin, cover, SHA, COVER]);
    assert.equal(withCover.cover_url, COVER);

    const rejected = randomUUID();
    await rpc(service, "teorema_reserve_exam_upload($1,$2,$3,'PDF','ruim.pdf',100,'application/pdf')", [admin, exam, rejected]);
    await assert.rejects(rpc(service, "teorema_reject_exam_upload($1,$2,'x')", [admin, rejected]), /Reason required/);
    await service(tx => tx.query("select teorema_reject_exam_upload($1,$2,'PDF corrompido')", [admin, rejected]));
    await assert.rejects(rpc(service, "teorema_finish_exam_upload($1,$2,$3,1,null)", [admin, rejected, SHA]), /cannot be finalized/);

    const revision = withCover.revision as number;
    const op = randomUUID();
    const published = await rpc(service, "teorema_set_exam_state($1,$2,'PUBLISHED',$3,$4)", [admin, exam, revision, op]);
    assert.equal(published.state, "PUBLISHED"); assert.ok(published.published_at);
    // Replaying the same operation is idempotent; reusing it for another action is refused.
    assert.equal((await rpc(service, "teorema_set_exam_state($1,$2,'PUBLISHED',$3,$4)", [admin, exam, revision, op])).revision, revision + 1);
    await assert.rejects(rpc(service, "teorema_set_exam_state($1,$2,'ARCHIVED',$3,$4)", [admin, exam, revision + 1, op]), /Operation reused/);
    await assert.rejects(rpc(service, "teorema_save_exam($1,$2,$3,'outro-endereco','ENEM 2024 — 1º dia','','Matemática',null,2024,'INEP')", [admin, exam, revision + 1]), /Published address cannot change/);
    const unpublished = await rpc(service, "teorema_set_exam_state($1,$2,'UNPUBLISHED',$3,$4)", [admin, exam, revision + 1, randomUUID()]);
    const archived = await rpc(service, "teorema_set_exam_state($1,$2,'ARCHIVED',$3,$4)", [admin, exam, unpublished.revision, randomUUID()]);
    await assert.rejects(rpc(service, "teorema_set_exam_state($1,$2,'PUBLISHED',$3,$4)", [admin, exam, archived.revision, randomUUID()]), /Archived exam/);
    await assert.rejects(rpc(service, "teorema_save_exam($1,$2,$3,'prova-enem-2024','Novo','','Matemática',null,null,null)", [admin, exam, archived.revision]), /Archived exam/);

    const actions = (await db.query<{ action: string }>("select action from admin_audit_events where actor_id=$1 and action like 'EXAM_%' order by created_at,action", [admin])).rows.map(r => r.action);
    for (const action of ["EXAM_CREATED", "EXAM_UPDATED", "EXAM_FILE_VALIDATED", "EXAM_FILE_REPLACED", "EXAM_COVER_VALIDATED", "EXAM_FILE_REJECTED", "EXAM_PUBLISHED", "EXAM_UNPUBLISHED", "EXAM_ARCHIVED"]) {
      assert.ok(actions.includes(action), action);
    }
    await assert.rejects(db.query("update admin_audit_events set reason='alterado' where action='EXAM_CREATED'"), /immutable/);
  } finally { await db.close(); }
});

test("visitors read only published exams and public columns; private tables and RPCs stay server-only", async () => {
  const { db, users, service } = await cartDatabase();
  const admin = users[0].id;
  try {
    const { exam } = await publishedExam(db, service, admin);
    const draft = randomUUID();
    await rpc(service, "teorema_save_exam($1,$2,0,'rascunho-secreto','Rascunho','','História',null,null,null)", [admin, draft]);
    for (const role of ["anon", "authenticated"]) {
      await db.exec(`set role ${role}`);
      if (role === "authenticated") await db.query("select set_config('request.jwt.claim.sub',$1,false)", [users[1].id]);
      const rows = (await db.query<{ id: string }>("select id,slug,title,subject,grade,exam_year,board,cover_url,published_at from exams")).rows;
      assert.deepEqual(rows.map(r => r.id), [exam]);
      await assert.rejects(db.query("select state from exams"), /permission denied/);
      await assert.rejects(db.query("select created_by from exams"), /permission denied/);
      await assert.rejects(db.query("insert into exams(id,slug,title,subject,created_by) values($1,'x-y-z','Título','Mat',$2)", [randomUUID(), admin]), /permission denied/);
      await assert.rejects(db.query("update exams set title='Hackeado'"), /permission denied/);
      for (const table of ["exam_files", "exam_uploads", "teorema_private.exam_unlocks"]) {
        await assert.rejects(db.query(`select * from ${table}`), /permission denied/);
      }
      for (const call of ["teorema_start_exam_unlock($1,$1)", "teorema_complete_exam_unlock($1,$1,$1,'GRANTED')", "teorema_exam_unlock_stats($1)",
        "teorema_save_exam($1,$1,0,'a-b-c','Título','','Mat',null,null,null)", "teorema_set_exam_state($1,$1,'PUBLISHED',1,$1)"]) {
        await assert.rejects(db.query(`select ${call}`, [users[1].id]), /permission denied/);
      }
      await db.exec("reset role");
    }
    // Client credentials can never touch objects in the private exam bucket, even with a broad future policy.
    const guard = (await db.query<{ n: number }>("select count(*)::int as n from pg_policies where tablename='objects' and policyname='teorema_exam_objects_guard' and permissive='RESTRICTIVE'")).rows[0];
    assert.equal(guard.n, 1);
    const bucket = (await db.query<{ public: boolean }>("select public from storage.buckets where id='teorema-provas'")).rows[0];
    assert.equal(bucket.public, false);
  } finally { await db.close(); }
});

test("an ad unlock is single use, bound to account and exam, expires, and needs a minimum wait", async () => {
  const { db, users, service } = await cartDatabase();
  const admin = users[0].id, alice = users[1].id, bob = users[2].id;
  try {
    const { exam, file, slug } = await publishedExam(db, service, admin);
    await assert.rejects(rpc(service, "teorema_start_exam_unlock($1,$2)", [alice, randomUUID()]), /Exam not available/);
    await assert.rejects(rpc(service, "teorema_start_exam_unlock($1,$2)", [randomUUID(), exam]), /Confirmed account/);
    const started = await rpc(service, "teorema_start_exam_unlock($1,$2)", [alice, exam]);
    const nonce = started.nonce as string;
    assert.equal(started.minSeconds, 5);
    await assert.rejects(rpc(service, "teorema_complete_exam_unlock($1,$2,$3,'GRANTED')", [alice, exam, nonce]), /Unlock too early/);
    await backdate(db, nonce, 6);
    await assert.rejects(rpc(service, "teorema_complete_exam_unlock($1,$2,$3,'GRANTED')", [bob, exam, nonce]), /Unlock not found/);
    await assert.rejects(rpc(service, "teorema_complete_exam_unlock($1,$2,$3,'GRANTED')", [alice, randomUUID(), nonce]), /Unlock not found/);
    await assert.rejects(rpc(service, "teorema_complete_exam_unlock($1,$2,$3,'WATCHED')", [alice, exam, nonce]), /Invalid unlock/);
    await assert.rejects(rpc(service, "teorema_complete_exam_unlock($1,$2,$3,'GRANTED')", [alice, exam, randomUUID()]), /Unlock not found/);
    const done = await rpc(service, "teorema_complete_exam_unlock($1,$2,$3,'GRANTED')", [alice, exam, nonce]);
    assert.deepEqual(done, { fileId: file, bucket: "teorema-provas", objectKey: `exams/${exam}/${file}.pdf`, sha256: SHA, sizeBytes: 1000, fileName: `${slug}.pdf` });
    await assert.rejects(rpc(service, "teorema_complete_exam_unlock($1,$2,$3,'GRANTED')", [alice, exam, nonce]), /Unlock already used/);
    // A used unlock is history even for the server role.
    await assert.rejects(service(tx => tx.query("update teorema_private.exam_unlocks set state='STARTED',outcome=null,file_id=null,used_at=null where id=$1", [nonce])), /immutable/);

    // Expiry and supersession: a new session for the same exam closes the previous open one.
    const old = (await rpc(service, "teorema_start_exam_unlock($1,$2)", [alice, exam])).nonce as string;
    const fresh = (await rpc(service, "teorema_start_exam_unlock($1,$2)", [alice, exam])).nonce as string;
    await backdate(db, fresh, 6);
    await assert.rejects(rpc(service, "teorema_complete_exam_unlock($1,$2,$3,'GRANTED')", [alice, exam, old]), /Unlock expired|Unlock too early/);
    const noFill = await rpc(service, "teorema_complete_exam_unlock($1,$2,$3,'NO_FILL')", [alice, exam, fresh]);
    assert.equal(noFill.fileId, file);
    const late = (await rpc(service, "teorema_start_exam_unlock($1,$2)", [bob, exam])).nonce as string;
    await backdate(db, late, 601);
    await assert.rejects(rpc(service, "teorema_complete_exam_unlock($1,$2,$3,'GRANTED')", [bob, exam, late]), /Unlock expired/);

    // Unpublishing closes the door for open sessions too.
    const pending = (await rpc(service, "teorema_start_exam_unlock($1,$2)", [bob, exam])).nonce as string;
    await backdate(db, pending, 6);
    const revision = (await db.query<{ revision: number }>("select revision from exams where id=$1", [exam])).rows[0].revision;
    await rpc(service, "teorema_set_exam_state($1,$2,'UNPUBLISHED',$3,$4)", [admin, exam, revision, randomUUID()]);
    await assert.rejects(rpc(service, "teorema_complete_exam_unlock($1,$2,$3,'GRANTED')", [bob, exam, pending]), /Exam not available/);
    await assert.rejects(rpc(service, "teorema_start_exam_unlock($1,$2)", [bob, exam]), /Exam not available/);

    // Banned accounts are refused like everywhere else in the commerce layer.
    await db.query("update auth.users set banned_until=now()+interval '1 hour' where id=$1", [bob]);
    await assert.rejects(rpc(service, "teorema_start_exam_unlock($1,$2)", [bob, exam]), /Confirmed account/);

    const stats = await service(async tx => (await tx.query<{ value: Row[] }>("select teorema_exam_unlock_stats($1) as value", [admin])).rows[0].value);
    assert.deepEqual(stats, [{ examId: exam, started: 5, granted: 1, noFill: 1, downloads: 2 }]);
    await assert.rejects(rpc(service, "teorema_exam_unlock_stats($1)", [alice]), /Administrator required/);
  } finally { await db.close(); }
});

test("exam budgets are per account and bounded within the 15 minute window", async () => {
  const { db, users, service } = await cartDatabase();
  const consume = (id: string, action: string) => rpc(service, "teorema_consume_request($1,$2)", [id, action]);
  try {
    for (let n = 0; n < 30; n++) assert.equal((await consume(users[1].id, "EXAM_UNLOCK")).allowed, true);
    const blocked = await consume(users[1].id, "EXAM_UNLOCK");
    assert.equal(blocked.allowed, false); assert.ok((blocked.retryAfterSeconds as number) <= 900);
    for (let n = 0; n < 15; n++) assert.equal((await consume(users[1].id, "EXAM_DOWNLOAD")).allowed, true);
    assert.equal((await consume(users[1].id, "EXAM_DOWNLOAD")).allowed, false);
    assert.equal((await consume(users[2].id, "EXAM_DOWNLOAD")).allowed, true);
    // Existing budgets keep their previous limits.
    for (let n = 0; n < 20; n++) assert.equal((await consume(users[2].id, "PDF_DOWNLOAD")).allowed, true);
    assert.equal((await consume(users[2].id, "PDF_DOWNLOAD")).allowed, false);
  } finally { await db.close(); }
});

test("verify-exams.sql reports zero violations on the migrated schema", async () => {
  const { db, users, service } = await cartDatabase();
  try {
    await publishedExam(db, service, users[0].id);
    const sql = await (await import("node:fs/promises")).readFile("supabase/verify-exams.sql", "utf8");
    const rows = (await db.query<{ check_name: string; violations: number }>(sql)).rows;
    assert.equal(rows.length, 10);
    for (const row of rows) assert.equal(Number(row.violations), 0, row.check_name);
    // The script is not vacuous: an accidental client grant is reported.
    await db.exec("grant select on public.exam_files to anon");
    const broken = (await db.query<{ check_name: string; violations: number }>(sql)).rows.find(r => r.check_name === "03_client_table_grants")!;
    assert.equal(Number(broken.violations), 1);
  } finally { await db.close(); }
});
