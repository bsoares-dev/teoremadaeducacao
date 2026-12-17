import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { rewardedAdConfig, GOOGLE_TEST_REWARDED_UNIT } from "../lib/rewarded-ad";
import { runRewardedAd } from "../lib/gpt-rewarded";
import { headerRules, securityHeaders, examPageSecurityPolicy, EXAM_PAGE_PATTERN } from "../config/security-headers.mjs";

test("ad mode: real unit when configured, Google test unit only outside Production, no test switches in Production", () => {
  const unit = "/21812345678/teorema/provas_rewarded";
  assert.deepEqual(rewardedAdConfig({ VERCEL_ENV: "production", TEOREMA_REWARDED_AD_UNIT: unit }), { mode: "gpt", adUnit: unit });
  assert.deepEqual(rewardedAdConfig({ VERCEL_ENV: "production" }), { mode: "unavailable", adUnit: null });
  assert.deepEqual(rewardedAdConfig({ NODE_ENV: "production" }), { mode: "unavailable", adUnit: null });
  assert.deepEqual(rewardedAdConfig({ VERCEL_ENV: "production", TEOREMA_REWARDED_AD_UNIT: "javascript:alert(1)" }), { mode: "unavailable", adUnit: null });
  assert.deepEqual(rewardedAdConfig({ VERCEL_ENV: "production" }, "sem-estoque"), { mode: "unavailable", adUnit: null });
  assert.deepEqual(rewardedAdConfig({ VERCEL_ENV: "production", TEOREMA_REWARDED_AD_UNIT: unit }, "simulado"), { mode: "gpt", adUnit: unit });
  assert.deepEqual(rewardedAdConfig({ VERCEL_ENV: "preview" }), { mode: "gpt", adUnit: GOOGLE_TEST_REWARDED_UNIT });
  assert.deepEqual(rewardedAdConfig({ NODE_ENV: "development" }, "sem-estoque"), { mode: "simulated-no-fill", adUnit: null });
  assert.deepEqual(rewardedAdConfig({ VERCEL_ENV: "preview" }, ["simulado"]), { mode: "simulated", adUnit: null });
});

type Listener = (event: Record<string, unknown>) => void;
function fakeTag(options: { slot?: boolean; visible?: boolean } = {}) {
  const listeners = new Map<string, Listener[]>(), destroyed: unknown[] = [];
  const slot = { addService() { return slot; } };
  const pubads = {
    addEventListener(type: string, listener: Listener) { listeners.set(type, [...(listeners.get(type) || []), listener]); return pubads; },
    removeEventListener(type: string, listener: Listener) { listeners.set(type, (listeners.get(type) || []).filter(l => l !== listener)); return true; },
  };
  const tag = {
    cmd: { push(callback: () => void) { callback(); } },
    enums: { OutOfPageFormat: { REWARDED: 4 } },
    defineOutOfPageSlot: () => options.slot === false ? null : slot,
    pubads: () => pubads, enableServices() {}, display() {}, setConfig() {},
    destroySlots(slots: unknown[]) { destroyed.push(...slots); return true; },
  };
  const emit = (type: string, extra: Record<string, unknown> = {}) => { for (const listener of listeners.get(type) || []) listener({ slot, ...extra }); };
  const ready = () => emit("rewardedSlotReady", { makeRewardedVisible: () => options.visible !== false });
  const active = () => [...listeners.values()].reduce((n, list) => n + list.length, 0);
  return { tag, emit, ready, active, destroyed, slot };
}
async function withTag<T>(tag: unknown, run: () => Promise<T>) {
  (globalThis as unknown as { window: unknown }).window = { googletag: tag };
  try { return await run(); } finally { delete (globalThis as unknown as { window?: unknown }).window; }
}
const tick = () => new Promise(resolve => setTimeout(resolve, 0));

test("GPT rewarded runner resolves each outcome once and always cleans up", async () => {
  // Watched to the end: reward granted, then the student closes the ad.
  let fake = fakeTag();
  let result = await withTag(fake.tag, async () => {
    const pending = runRewardedAd("/1234/x", async () => true);
    fake.ready(); await tick(); fake.emit("rewardedSlotGranted"); fake.emit("rewardedSlotClosed");
    return pending;
  });
  assert.equal(result, "GRANTED"); assert.equal(fake.active(), 0); assert.deepEqual(fake.destroyed, [fake.slot]);

  // Closed before the reward.
  fake = fakeTag();
  result = await withTag(fake.tag, async () => { const p = runRewardedAd("/1234/x", async () => true); fake.ready(); await tick(); fake.emit("rewardedSlotClosed"); return p; });
  assert.equal(result, "CLOSED");

  // "Agora não" on our prompt.
  fake = fakeTag();
  result = await withTag(fake.tag, async () => { const p = runRewardedAd("/1234/x", async () => false); fake.ready(); return p; });
  assert.equal(result, "CLOSED"); assert.equal(fake.active(), 0);

  // No ad from Google, page not eligible, or the overlay refused to open.
  fake = fakeTag();
  result = await withTag(fake.tag, async () => { const p = runRewardedAd("/1234/x", async () => true); fake.emit("slotRenderEnded", { isEmpty: true }); return p; });
  assert.equal(result, "NO_FILL");
  fake = fakeTag({ slot: false });
  assert.equal(await withTag(fake.tag, () => runRewardedAd("/1234/x", async () => true)), "NO_FILL");
  fake = fakeTag({ visible: false });
  result = await withTag(fake.tag, async () => { const p = runRewardedAd("/1234/x", async () => true); fake.ready(); return p; });
  assert.equal(result, "NO_FILL");

  // Script blocked (ad blocker) or no answer: falls back to NO_FILL after the timeout.
  const blocked = { cmd: { push() {} } };
  assert.equal(await withTag(blocked, () => runRewardedAd("/1234/x", async () => true, 20)), "NO_FILL");

  // A grant after the result is settled changes nothing.
  fake = fakeTag();
  result = await withTag(fake.tag, async () => { const p = runRewardedAd("/1234/x", async () => false); fake.ready(); await tick(); fake.emit("rewardedSlotGranted"); fake.emit("rewardedSlotClosed"); return p; });
  assert.equal(result, "CLOSED");
});

test("only exam pages get the nonce policy; every other page keeps the static allowlist", () => {
  const env = { NODE_ENV: "production", NEXT_PUBLIC_SUPABASE_URL: "https://example.supabase.co" };
  const nonce = Buffer.from("0123456789abcdef0123").toString("base64");
  const policy = examPageSecurityPolicy(nonce, env);
  for (const part of [`script-src 'nonce-${nonce}' 'strict-dynamic'`, "frame-ancestors 'none'", "object-src 'none'", "base-uri 'self'", "form-action 'self'", "frame-src https:"]) {
    assert.ok(policy.includes(part), part);
  }
  assert.doesNotMatch(policy, /frame-src[^;]*http:|ws:/);
  assert.throws(() => examPageSecurityPolicy("abc'; script-src *", env));
  for (const path of ["/provas/enem-2024", "/provas/a1"]) assert.ok(EXAM_PAGE_PATTERN.test(path), path);
  for (const path of ["/provas", "/provas/", "/provas/a/b", "/materiais", "/provas/ENEM"]) assert.ok(!EXAM_PAGE_PATTERN.test(path), path);

  const rules = headerRules(env);
  const csp = rules.filter(rule => rule.headers.some(header => header.key === "Content-Security-Policy"));
  assert.deepEqual(csp.map(rule => rule.source), ["/:path((?!provas/).*)"]);
  const global = new RegExp(`^${"/:path((?!provas/).*)".replace("/:path", "/")}$`);
  for (const path of ["/", "/provas", "/materiais", "/admin", "/api/exams/x/unlock"]) assert.ok(global.test(path), path);
  for (const path of ["/provas/enem-2024"]) assert.ok(!global.test(path), path);
  // The other protections still apply to exam pages.
  const examRule = rules.find(rule => rule.source === "/provas/:path+");
  assert.deepEqual(examRule?.headers.map(h => h.key).sort(), ["Permissions-Policy", "Referrer-Policy", "X-Content-Type-Options", "X-Frame-Options"]);
  assert.ok(!/https:;|frame-src https/.test(Object.fromEntries(securityHeaders(env).map(h => [h.key, h.value]))["Content-Security-Policy"]));
});

test("gpt.js loads only when a signed-in student clicks Baixar PDF on an exam page, with the request nonce", async () => {
  const page = await readFile("app/provas/[slug]/page.tsx", "utf8");
  assert.match(page, /nonce=\{nonce\}/);
  assert.doesNotMatch(page, /<Script|GPT_SCRIPT_URL/);
  const button = await readFile("app/provas/exam-download.tsx", "utf8");
  assert.match(button, /runRewardedAd\(ad\.adUnit, offer, 10000, nonce\)/);
  assert.match(button, /if \(!signedIn\) return/);
  assert.match(button, /Saiba mais na <Link href="\/privacidade#anuncios">/);
  for (const file of ["app/layout.tsx", "app/provas/page.tsx", "app/materiais/page.tsx", "app/page.tsx"]) {
    assert.doesNotMatch(await readFile(file, "utf8"), /gpt\.js|GPT_SCRIPT_URL|googletag/, file);
  }
  const proxy = await readFile("proxy.ts", "utf8");
  assert.match(proxy, /EXAM_PAGE_PATTERN\.test\(request\.nextUrl\.pathname\)/);
  assert.match(proxy, /crypto\.randomUUID\(\)/);
});

test("gpt.js is injected once, with the page nonce", async () => {
  const { loadGpt } = await import("../lib/gpt-rewarded");
  const added: { src: string; nonce: string; async: boolean }[] = [];
  (globalThis as unknown as { document: unknown }).document = {
    querySelector: (selector: string) => added.find(s => selector.includes(s.src)) || null,
    createElement: () => ({ src: "", nonce: "", async: false }),
    head: { appendChild: (script: { src: string; nonce: string; async: boolean }) => added.push(script) },
  };
  try {
    loadGpt("bm9uY2UtdmFsb3ItdGVzdGU="); loadGpt("bm9uY2UtdmFsb3ItdGVzdGU=");
    assert.equal(added.length, 1);
    assert.equal(added[0].src, "https://securepubads.g.doubleclick.net/tag/js/gpt.js");
    assert.equal(added[0].nonce, "bm9uY2UtdmFsb3ItdGVzdGU="); assert.equal(added[0].async, true);
  } finally { delete (globalThis as unknown as { document?: unknown }).document; }
});

test("privacy policy is public, linked from every public footer and the signup, and names every data processor", async () => {
  const policy = await readFile("app/privacidade/page.tsx", "utf8");
  for (const name of ["Supabase", "Vercel", "Resend", "Google Ad Manager", "WhatsApp", "art. 18", "ANPD", "CPF", "myadcenter.google.com"]) assert.ok(policy.includes(name), name);
  const home = await readFile("app/home-content.tsx", "utf8");
  const whatsapp = /whatsappNumber = "(\d+)"/.exec(home)?.[1];
  assert.ok(whatsapp && policy.includes(`wa.me/${whatsapp}`), "same WhatsApp as the home page");
  for (const file of ["app/home-content.tsx", "app/materiais/page.tsx", "app/provas/page.tsx", "app/provas/[slug]/page.tsx", "app/cadastro/page.tsx"]) {
    assert.match(await readFile(file, "utf8"), /href="\/privacidade"/, file);
  }
});
