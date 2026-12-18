"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { Download, PlayCircle } from "lucide-react";
import { remainingWait, type AdConfig, type AdResult } from "@/lib/rewarded-ad";
import { runRewardedAd } from "@/lib/gpt-rewarded";

type Phase = "idle" | "starting" | "loading-ad" | "offer" | "playing" | "watching" | "downloading" | "done";
const SIMULATED_AD_SECONDS = 5;

async function post<T>(url: string, body: unknown): Promise<T> {
  const response = await fetch(url, { method: "POST", cache: "no-store", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const wait = Number(data.retryAfterSeconds);
    throw new Error(response.status === 429 && wait ? `Muitos downloads em pouco tempo. Tente de novo em ${Math.ceil(wait / 60)} min.` : data.error || "Não foi possível concluir. Tente novamente.");
  }
  return data as T;
}

export default function ExamDownload({ examId, slug, title, signedIn, ad, nonce }: { examId: string; slug: string; title: string; signedIn: boolean; ad: AdConfig; nonce?: string }) {
  const [phase, setPhase] = useState<Phase>("idle");
  const [error, setError] = useState("");
  const [seconds, setSeconds] = useState(SIMULATED_AD_SECONDS);
  const decision = useRef<((accepted: boolean) => void) | null>(null);
  const countdown = useRef<((result: AdResult) => void) | null>(null);
  const dialog = useRef<HTMLDivElement | null>(null);
  const busy = phase !== "idle" && phase !== "done";

  // Simulated ad (tests only): counts down, then grants the reward.
  useEffect(() => {
    if (phase !== "playing") return;
    setSeconds(SIMULATED_AD_SECONDS);
    const timer = setInterval(() => setSeconds(value => Math.max(0, value - 1)), 1000);
    return () => clearInterval(timer);
  }, [phase]);
  useEffect(() => { if (phase === "playing" && seconds === 0) countdown.current?.("GRANTED"); }, [phase, seconds]);
  useEffect(() => { if (phase === "offer" || phase === "playing") dialog.current?.focus(); }, [phase]);

  // Our own prompt, shown only once an ad is actually ready (as in the example Anderson sent).
  function offer(): Promise<boolean> {
    return new Promise(resolve => { decision.current = resolve; setPhase("offer"); });
  }
  function decide(accepted: boolean) {
    const resolve = decision.current; decision.current = null;
    if (accepted) setPhase(ad.mode === "gpt" ? "watching" : "playing");
    resolve?.(accepted);
  }

  async function showAd(): Promise<AdResult> {
    if (ad.mode === "unavailable") return "NO_FILL";
    if (ad.mode === "simulated-no-fill") { await new Promise(resolve => setTimeout(resolve, 1500)); return "NO_FILL"; }
    if (ad.mode === "gpt" && ad.adUnit) return runRewardedAd(ad.adUnit, offer, 10000, nonce);
    if (!(await offer())) return "CLOSED";
    return new Promise(resolve => { countdown.current = resolve; });
  }

  async function start() {
    if (busy) return;
    setError(""); setPhase("starting");
    try {
      const opened = await post<{ nonce: string; minSeconds: number }>(`/api/exams/${examId}/unlock`, {});
      const startedAt = Date.now();
      setPhase("loading-ad");
      const result = await showAd();
      countdown.current = null; decision.current = null;
      if (result === "CLOSED") { setPhase("idle"); setError("O download só é liberado depois do anúncio. Tente de novo quando quiser."); return; }
      setPhase("downloading");
      await new Promise(resolve => setTimeout(resolve, remainingWait(startedAt, opened.minSeconds)));
      const file = await post<{ url: string; fileName: string }>(`/api/exams/${examId}/download`, { nonce: opened.nonce, outcome: result });
      // The signed URL answers with Content-Disposition: attachment and expires in 60 seconds.
      window.location.assign(file.url);
      setPhase("done");
    } catch (cause) {
      countdown.current = null; decision.current = null; setPhase("idle");
      setError(cause instanceof Error ? cause.message : "Não foi possível concluir. Tente novamente.");
    }
  }

  if (!signedIn) return <div className="exam-download">
    <Link className="catalog-add" href={`/login?next=${encodeURIComponent(`/provas/${slug}`)}`}><Download size={18} aria-hidden="true" />Entrar para baixar o PDF</Link>
    <p className="exam-download-note">É grátis: crie sua conta, confirme o e-mail e assista a um anúncio rápido para liberar o download.</p>
  </div>;

  const label = { idle: "Baixar PDF", starting: "Preparando...", "loading-ad": "Carregando anúncio...", offer: "Aguardando...", playing: "Anúncio em andamento...",
    watching: "Anúncio em andamento...", downloading: "Liberando o download...", done: "Baixar de novo" }[phase];
  return <div className="exam-download">
    <button className="catalog-add" type="button" onClick={start} disabled={busy}><Download size={18} aria-hidden="true" />{label}</button>
    <p className="exam-download-note" role="status">{phase === "done" ? "Download iniciado. Para baixar de novo, assista a outro anúncio."
      : phase === "downloading" ? "Preparando seu PDF..." : "Assista a um anúncio rápido para liberar o download."}</p>
    {error ? <p className="exam-download-error" role="alert">{error}</p> : null}
    {ad.mode === "gpt" ? <p className="exam-download-privacy">Ao clicar em Baixar PDF, o anúncio é exibido pelo Google, que pode usar cookies.
      Saiba mais na <Link href="/privacidade#anuncios">Política de Privacidade</Link>.</p> : null}
    {phase === "offer" || phase === "playing" ? <div className="exam-ad-backdrop">
      <div className="exam-ad-dialog" role="dialog" aria-modal="true" aria-labelledby="exam-ad-title" tabIndex={-1} ref={dialog}
        onKeyDown={event => { if (event.key === "Escape" && phase === "offer") decide(false); }}>
        {phase === "offer" ? <>
          <p className="eyebrow">Teorema <em>da Educação</em></p>
          <h2 id="exam-ad-title">Desbloqueie o arquivo</h2>
          <p>Assista a um anúncio rápido antes do download de <strong>{title}</strong>. É assim que mantemos as provas gratuitas.</p>
          <button className="catalog-add" type="button" onClick={() => decide(true)}><PlayCircle size={18} aria-hidden="true" />Ver anúncio para continuar</button>
          <button className="exam-ad-skip" type="button" onClick={() => decide(false)}>Agora não</button>
        </> : <>
          <p className="eyebrow">Anúncio de demonstração</p>
          <h2 id="exam-ad-title">O download será liberado em {seconds} s</h2>
          <div className="exam-ad-placeholder" aria-hidden="true">Espaço do anúncio</div>
          <button className="exam-ad-skip" type="button" onClick={() => countdown.current?.("CLOSED")}>Fechar sem liberar</button>
        </>}
      </div>
    </div> : null}
  </div>;
}
