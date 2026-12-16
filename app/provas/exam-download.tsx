"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { Download, PlayCircle } from "lucide-react";
import { remainingWait, type AdMode, type AdResult } from "@/lib/rewarded-ad";

type Phase = "idle" | "starting" | "offer" | "playing" | "downloading" | "done";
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

export default function ExamDownload({ examId, slug, title, signedIn, adMode }: { examId: string; slug: string; title: string; signedIn: boolean; adMode: AdMode }) {
  const [phase, setPhase] = useState<Phase>("idle");
  const [error, setError] = useState("");
  const [seconds, setSeconds] = useState(SIMULATED_AD_SECONDS);
  const session = useRef<{ nonce: string; startedAt: number; minSeconds: number } | null>(null);
  const adResult = useRef<((result: AdResult) => void) | null>(null);
  const dialog = useRef<HTMLDivElement | null>(null);

  // Simulated ad: counts down, then grants the reward. "Agora não" closes without reward.
  useEffect(() => {
    if (phase !== "playing") return;
    setSeconds(SIMULATED_AD_SECONDS);
    const timer = setInterval(() => setSeconds(value => Math.max(0, value - 1)), 1000);
    return () => clearInterval(timer);
  }, [phase]);
  useEffect(() => { if (phase === "playing" && seconds === 0) adResult.current?.("GRANTED"); }, [phase, seconds]);
  useEffect(() => { if (phase === "offer" || phase === "playing") dialog.current?.focus(); }, [phase]);

  function showAd(): Promise<AdResult> {
    if (adMode === "simulated-no-fill") return new Promise(resolve => setTimeout(() => resolve("NO_FILL"), 1500));
    return new Promise(resolve => { adResult.current = resolve; setPhase("offer"); });
  }

  async function start() {
    if (phase !== "idle" && phase !== "done") return;
    setError(""); setPhase("starting");
    try {
      const opened = await post<{ nonce: string; minSeconds: number }>(`/api/exams/${examId}/unlock`, {});
      session.current = { nonce: opened.nonce, minSeconds: opened.minSeconds, startedAt: Date.now() };
      const result = await showAd();
      adResult.current = null;
      if (result === "CLOSED") { setPhase("idle"); setError("O download só é liberado depois do anúncio. Tente de novo quando quiser."); return; }
      setPhase("downloading");
      const current = session.current;
      await new Promise(resolve => setTimeout(resolve, remainingWait(current.startedAt, current.minSeconds)));
      const file = await post<{ url: string; fileName: string }>(`/api/exams/${examId}/download`, { nonce: current.nonce, outcome: result });
      // The signed URL answers with Content-Disposition: attachment and expires in 60 seconds.
      window.location.assign(file.url);
      setPhase("done");
    } catch (cause) {
      adResult.current = null; setPhase("idle");
      setError(cause instanceof Error ? cause.message : "Não foi possível concluir. Tente novamente.");
    } finally { session.current = null; }
  }

  if (!signedIn) return <div className="exam-download">
    <Link className="catalog-add" href={`/login?next=${encodeURIComponent(`/provas/${slug}`)}`}><Download size={18} aria-hidden="true" />Entrar para baixar o PDF</Link>
    <p className="exam-download-note">É grátis: crie sua conta, confirme o e-mail e assista a um anúncio rápido para liberar o download.</p>
  </div>;

  return <div className="exam-download">
    <button className="catalog-add" type="button" onClick={start} disabled={phase !== "idle" && phase !== "done"}>
      <Download size={18} aria-hidden="true" />
      {phase === "starting" ? "Preparando..." : phase === "downloading" ? "Liberando o download..." : phase === "done" ? "Baixar de novo" : "Baixar PDF"}
    </button>
    <p className="exam-download-note">{phase === "done" ? "Download iniciado. Para baixar de novo, assista a outro anúncio." : "Assista a um anúncio rápido para liberar o download."}</p>
    {error ? <p className="exam-download-error" role="alert">{error}</p> : null}
    {phase === "offer" || phase === "playing" ? <div className="exam-ad-backdrop">
      <div className="exam-ad-dialog" role="dialog" aria-modal="true" aria-labelledby="exam-ad-title" tabIndex={-1} ref={dialog}>
        {phase === "offer" ? <>
          <p className="eyebrow">Teorema <em>da Educação</em></p>
          <h2 id="exam-ad-title">Desbloqueie o arquivo</h2>
          <p>Assista a um anúncio rápido antes do download de <strong>{title}</strong>. É assim que mantemos as provas gratuitas.</p>
          <button className="catalog-add" type="button" onClick={() => setPhase("playing")}><PlayCircle size={18} aria-hidden="true" />Ver anúncio para continuar</button>
          <button className="exam-ad-skip" type="button" onClick={() => adResult.current?.("CLOSED")}>Agora não</button>
        </> : <>
          <p className="eyebrow">Anúncio de demonstração</p>
          <h2 id="exam-ad-title">O download será liberado em {seconds} s</h2>
          <div className="exam-ad-placeholder" aria-hidden="true">Espaço do anúncio</div>
          <p className="exam-download-note">Nesta fase o anúncio é simulado. O anúncio real do Google entra na etapa 4.</p>
          <button className="exam-ad-skip" type="button" onClick={() => adResult.current?.("CLOSED")}>Fechar sem liberar</button>
        </>}
      </div>
    </div> : null}
  </div>;
}
