import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { examSchema, examStateSchema, slugify, examFinalKey, examStagingKey, examFinalBucket, examsEnabled, statsByExam } from "../lib/exams-contract";
import { uploadSchema } from "../lib/uploads";
import { cartDatabase } from "../scripts/fixtures/cart-database.mjs";

const valid = { id: randomUUID(), revision: 0, slug: "enem-2024-dia-1", title: "ENEM 2024 — 1º dia", description: "", subject: "Matemática", grade: "", board: "", examYear: "" };

test("exam form schema normalizes optional fields and mirrors the database limits", () => {
  const parsed = examSchema.parse({ ...valid, slug: " ENEM-2024-Dia-1 ", grade: " 3º ano ", examYear: "2024" });
  assert.equal(parsed.slug, "enem-2024-dia-1"); assert.equal(parsed.grade, "3º ano"); assert.equal(parsed.examYear, 2024);
  assert.equal(examSchema.parse(valid).examYear, null);
  assert.equal(examSchema.parse({ ...valid, examYear: 2019 }).examYear, 2019);
  for (const change of [{ slug: "enem 2024" }, { slug: "-enem" }, { slug: "ab" }, { slug: "prova--dupla" }, { title: "AB" }, { subject: "M" },
    { board: "X" }, { examYear: "1800" }, { examYear: "2024.5" }, { description: "x".repeat(2001) }, { actorId: randomUUID() }, { id: "1" }]) {
    assert.equal(examSchema.safeParse({ ...valid, ...change }).success, false, JSON.stringify(change));
  }
  assert.equal(examStateSchema.safeParse({ state: "DRAFT", revision: 1, operationId: randomUUID() }).success, false);
  assert.equal(examStateSchema.safeParse({ state: "PUBLISHED", revision: 1, operationId: randomUUID() }).success, true);
});

test("slug suggestion produces addresses the database accepts", () => {
  assert.equal(slugify("Prova ENEM 2024 — 1º dia"), "prova-enem-2024-1o-dia");
  assert.equal(slugify("  Ciências: Ação & Reação!  "), "ciencias-acao-reacao");
  assert.equal(slugify("x".repeat(130)).length, 120);
  assert.equal(slugify("a-".repeat(80)).endsWith("-"), false);
  assert.equal(examSchema.safeParse({ ...valid, slug: slugify("Simulado Fuvest 2ª fase") }).success, true);
});

test("object keys and buckets match the keys enforced by the migration", async () => {
  const { db, users, service } = await cartDatabase();
  const admin = users[0].id, exam = randomUUID(), upload = randomUUID();
  try {
    await service(tx => tx.query("select teorema_save_exam($1,$2,0,'prova-chaves','Prova chaves','','Mat',null,null,null)", [admin, exam]));
    await service(tx => tx.query("select teorema_reserve_exam_upload($1,$2,$3,'PDF','p.pdf',10,'application/pdf')", [admin, exam, upload]));
    const row = (await db.query<{ object_key: string; bucket_id: string }>("select object_key,bucket_id from exam_files where id=$1", [upload])).rows[0];
    assert.equal(row.object_key, examFinalKey({ id: upload, exam_id: exam, kind: "PDF" }));
    assert.equal(row.bucket_id, examFinalBucket("PDF"));
  } finally { await db.close(); }
  assert.equal(examFinalKey({ id: upload, exam_id: exam, kind: "COVER" }), `exams/${exam}/${upload}.webp`);
  assert.equal(examFinalBucket("COVER"), "teorema-covers");
  // Staging keys never collide with product staging keys.
  assert.equal(examStagingKey({ id: upload, exam_id: exam }), `incoming/exams/${exam}/${upload}`);
  assert.equal(uploadSchema.safeParse({ id: upload, kind: "PDF", name: "prova.pdf", size: 10, mime: "application/pdf" }).success, true);
});

test("exams stay off in Production unless explicitly enabled and fail closed on bad values", () => {
  assert.equal(examsEnabled({ VERCEL_ENV: "production", NODE_ENV: "production" }), false);
  assert.equal(examsEnabled({ VERCEL_ENV: "production", TEOREMA_EXAMS_ENABLED: "true" }), true);
  assert.equal(examsEnabled({ VERCEL_ENV: "preview" }), true);
  assert.equal(examsEnabled({ NODE_ENV: "development" }), true);
  assert.equal(examsEnabled({ VERCEL_ENV: "preview", TEOREMA_EXAMS_ENABLED: "false" }), false);
  assert.equal(examsEnabled({ VERCEL_ENV: "preview", TEOREMA_EXAMS_ENABLED: "yes" }), false);
  assert.equal(examsEnabled({ NODE_ENV: "test" }), false);
  assert.equal(examsEnabled({}), false);
});

test("admin counters parse the RPC shape and reject anything else", () => {
  const id = randomUUID();
  assert.deepEqual(statsByExam([{ examId: id, started: 3, granted: 1, noFill: 1, downloads: 2 }]).get(id), { started: 3, granted: 1, noFill: 1, downloads: 2 });
  assert.equal(statsByExam(null).size, 0);
  assert.throws(() => statsByExam([{ examId: id, started: 1, granted: 0, noFill: 0, downloads: 0, userId: randomUUID() }]));
});

test("every admin exam route authenticates through examAdmin and calls only exam RPCs", async () => {
  const root = "app/api/admin/exams";
  const files: string[] = [];
  async function walk(dir: string) {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) await walk(path); else if (entry.name === "route.ts") files.push(path);
    }
  }
  await walk(root);
  assert.equal(files.length, 6);
  for (const file of files) {
    const source = await readFile(file, "utf8");
    assert.match(source, /await examAdmin\(\)/, file);
    assert.match(source, /adminRoute\(/, file);
    for (const [, name] of source.matchAll(/rpc\("([a-z_]+)"/g)) assert.match(name, /^teorema_(.*exam.*|consume_request)$/, `${file}: ${name}`);
    assert.doesNotMatch(source, /teorema-pdfs|product_files|product_uploads/, file);
  }
});
