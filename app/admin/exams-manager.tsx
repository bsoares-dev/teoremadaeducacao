"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { uploadSchema } from "@/lib/uploads";
import { transferUpload } from "@/lib/upload-transfer";
import { examStateLabels, slugify, type ExamState, type ExamStats } from "@/lib/exams-contract";

type Exam = { id: string; slug: string; title: string; description: string; subject: string; grade: string | null; exam_year: number | null;
  board: string | null; state: ExamState; cover_url: string | null; revision: number; published_at: string | null; stats?: ExamStats };
type Version = { id: string; version: number; size_bytes: number; pages: number | null; validation_status: string; is_current: boolean; created_at: string };
type Pending = { id: string; kind: string; state: string; original_name: string; rejection_reason: string | null };
type Detail = { exam: Exam; files: Version[]; uploads: Pending[] };
type Ticket = { uploadId: string; uploadUrl: string };
type Form = { title: string; slug: string; subject: string; grade: string; board: string; examYear: string; description: string };
const blank: Form = { title: "", slug: "", subject: "", grade: "", board: "", examYear: "", description: "" };
const fileLabels: Record<string, string> = { UPLOADING: "Envio não concluído", VALIDATED: "Pronto", REJECTED: "Não concluído" };

function formFrom(exam: Exam): Form {
  return { title: exam.title, slug: exam.slug, subject: exam.subject, grade: exam.grade || "", board: exam.board || "",
    examYear: exam.exam_year ? String(exam.exam_year) : "", description: exam.description || "" };
}

export default function ExamsManager() {
  const router = useRouter();
  const [exams, setExams] = useState<Exam[]>([]);
  const [total, setTotal] = useState(0), [page, setPage] = useState(1), [refresh, setRefresh] = useState(0);
  const [includeArchived, setIncludeArchived] = useState(false);
  const [loading, setLoading] = useState(true), [busy, setBusy] = useState(false);
  const [error, setError] = useState(""), [notice, setNotice] = useState("");
  const [detail, setDetail] = useState<Detail | null>(null);
  const [form, setForm] = useState<Form>(blank), [slugTouched, setSlugTouched] = useState(false);
  const [file, setFile] = useState<File | null>(null), [kind, setKind] = useState<"PDF" | "COVER">("PDF");
  const [progress, setProgress] = useState(0), [phase, setPhase] = useState("");
  const draftId = useRef<string | null>(null), uploadId = useRef<string | null>(null), activeUpload = useRef<AbortController | null>(null);
  const fileInput = useRef<HTMLInputElement | null>(null), mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; void activeUpload.current?.abort(); }; }, []);

  const api = useCallback(async function api<T>(path: string, body?: unknown, signal?: AbortSignal): Promise<T> {
    const response = await fetch(path, { method: body === undefined ? "GET" : "POST", cache: "no-store", signal,
      ...(body === undefined ? {} : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }) });
    if (response.status === 401) { router.replace("/login?next=/admin"); throw new Error("Sessão encerrada."); }
    if (response.status === 403) { router.replace("/perfil"); throw new Error("Acesso negado."); }
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || "Não foi possível concluir.");
    return result;
  }, [router]);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true); setError("");
    void api<{ items: Exam[]; total: number }>(`/api/admin/exams?page=${page}${includeArchived ? "&archived=1" : ""}`, undefined, controller.signal)
      .then(result => { if (!controller.signal.aborted) {
        setExams(result.items); setTotal(result.total);
        const lastPage = Math.max(1, Math.ceil(result.total / 20));
        if (page > lastPage) setPage(lastPage);
      } })
      .catch(err => { if (!controller.signal.aborted) setError(err instanceof Error ? err.message : "Falha ao consultar provas."); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [page, refresh, includeArchived, api]);

  function report(err: unknown) { if (mounted.current) setError(err instanceof Error ? err.message : "Falha de conexão. Consulte o estado antes de repetir."); }
  async function reloadDetail(id: string) { const result = await api<Detail>(`/api/admin/exams/${id}`); setDetail(result); setForm(formFrom(result.exam)); setRefresh(v => v + 1); }

  async function open(id: string) {
    if (busy) return;
    setBusy(true); setError(""); setNotice("");
    try {
      const result = await api<Detail>(`/api/admin/exams/${id}`);
      setDetail(result); setForm(formFrom(result.exam)); setSlugTouched(true);
      setFile(null); setProgress(0); uploadId.current = null;
    } catch (err) { report(err); } finally { setBusy(false); }
  }

  function newExam() {
    setDetail(null); setForm(blank); setSlugTouched(false); setFile(null);
    draftId.current = null; uploadId.current = null; setError(""); setNotice("");
  }

  function changeTitle(title: string) {
    setForm(v => ({ ...v, title, slug: slugTouched ? v.slug : slugify(title) }));
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (busy) return;
    setBusy(true); setError(""); setNotice("");
    try {
      const id = detail?.exam.id || (draftId.current ||= crypto.randomUUID());
      await api<{ exam: Exam }>("/api/admin/exams", { ...form, id, revision: detail?.exam.revision || 0 });
      await reloadDetail(id); draftId.current = null; setSlugTouched(true);
      setNotice("Dados salvos. Envie o PDF (a capa é opcional) e depois clique em Publicar.");
    } catch (err) { report(err); } finally { setBusy(false); }
  }

  async function changeState(state: "PUBLISHED" | "UNPUBLISHED" | "ARCHIVED") {
    if (!detail || busy) return;
    const explanation = state === "ARCHIVED" ? "Arquivar tira a prova do site e bloqueia novas edições. O histórico é preservado. Confirmar?"
      : state === "UNPUBLISHED" ? "Despublicar tira a prova do site na hora; quem estiver assistindo ao anúncio não conseguirá baixar. Confirmar?"
      : "Publicar deixa a prova disponível para todos os alunos logados, liberada após o anúncio. Confirmar?";
    if (!window.confirm(explanation)) return;
    setBusy(true); setError(""); setNotice("");
    try {
      await api(`/api/admin/exams/${detail.exam.id}/state`, { state, revision: detail.exam.revision, operationId: crypto.randomUUID() });
      await reloadDetail(detail.exam.id); setNotice(`Prova ${examStateLabels[state].toLowerCase()}.`);
    } catch (err) { report(err); } finally { setBusy(false); }
  }

  async function finalize(id: string, reservedId: string) {
    const result = await api<Detail>(`/api/admin/exams/${id}/uploads/${reservedId}`, { action: "finalize" });
    setDetail(result); setRefresh(v => v + 1);
  }

  async function sendFile(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (!file || !detail || busy) return;
    setBusy(true); setError(""); setNotice(""); setProgress(0); setPhase("Autorizando envio privado...");
    try {
      const id = uploadId.current ||= crypto.randomUUID();
      const parsed = uploadSchema.parse({ id, kind, name: file.name, size: file.size, mime: file.type });
      const ticket = await api<Ticket>(`/api/admin/exams/${detail.exam.id}/uploads`, parsed);
      setPhase("Enviando para a área privada...");
      const controller = new AbortController(); activeUpload.current = controller;
      await transferUpload(file, ticket.uploadUrl, parsed.mime, value => { if (mounted.current) setProgress(value); }, controller.signal);
      setPhase("Conferindo o arquivo...");
      await finalize(detail.exam.id, ticket.uploadId);
      setFile(null); uploadId.current = null; if (fileInput.current) fileInput.current.value = "";
      setNotice(kind === "PDF" ? "PDF pronto. Clique em Publicar quando quiser liberar a prova." : "Capa pronta.");
    } catch (err) {
      if (err instanceof Error && err.name === "ZodError") setError("Confira formato, extensão e limite do arquivo: PDF 20 MiB; capa 5 MiB.");
      else report(err);
      try {
        const latest = await api<Detail>(`/api/admin/exams/${detail.exam.id}`); setDetail(latest); setRefresh(v => v + 1);
        if (latest.uploads.some(u => u.id === uploadId.current && u.state === "REJECTED")) uploadId.current = null;
      } catch { /* Keep the original, actionable error. */ }
    } finally { activeUpload.current = null; if (mounted.current) { setBusy(false); setPhase(""); } }
  }

  async function pendingAction(id: string, action: "finalize" | "cancel") {
    if (!detail || busy) return;
    setBusy(true); setError(""); setNotice("");
    try {
      if (action === "finalize") await finalize(detail.exam.id, id);
      else { await api(`/api/admin/exams/${detail.exam.id}/uploads/${id}`, { action }); await reloadDetail(detail.exam.id); }
      setNotice(action === "finalize" ? "Arquivo pronto." : "Envio cancelado. Os temporários podem ser limpos após 48 horas.");
    } catch (err) { report(err); } finally { setBusy(false); }
  }

  async function cleanup() {
    if (busy || !window.confirm("Remover temporários e arquivos rejeitados de envios com mais de 48 horas? PDFs e capas validados serão preservados.")) return;
    setBusy(true); setError("");
    try { const result = await api<{ message: string }>("/api/admin/exams/cleanup", { confirm: true }); setNotice(result.message); if (detail) await reloadDetail(detail.exam.id); }
    catch (err) { report(err); } finally { setBusy(false); }
  }

  function showArchived(show: boolean) {
    setIncludeArchived(show); setPage(1);
    if (!show && detail?.exam.state === "ARCHIVED") newExam();
  }

  const exam = detail?.exam;
  const archived = exam?.state === "ARCHIVED";
  const current = detail?.files.find(v => v.is_current);
  const slugLocked = Boolean(exam?.published_at);

  return <section className="catalog-manager" aria-label="Gestão de provas">
    <div className="catalog-toolbar"><button disabled={busy} onClick={newExam}>Nova prova</button>
      <button disabled={busy} onClick={() => setRefresh(v => v + 1)}>Atualizar lista</button>
      <button disabled={busy} onClick={cleanup}>Limpar envios expirados</button></div>
    {error ? <p className="account-notice error" role="alert">{error}</p> : null}
    {notice ? <p className="dashboard-message" role="status">{notice}</p> : null}
    <div className="catalog-editor">
      <div className="catalog-editor-heading"><div><p className="eyebrow">{exam ? examStateLabels[exam.state] : "Nova prova"}</p><h3>{exam ? "Editar prova" : "Cadastre uma prova."}</h3></div>
        {exam?.cover_url ? <img src={exam.cover_url} width={80} height={80} alt={`Capa de ${exam.title}`} referrerPolicy="no-referrer" /> : null}</div>
      <form className="product-form" onSubmit={save}>
        <fieldset disabled={busy || archived}>
          <label>Título<input required minLength={3} maxLength={160} value={form.title} onChange={e => changeTitle(e.target.value)} /></label>
          <label>Endereço na página<input required minLength={3} maxLength={120} pattern="[a-z0-9]+(-[a-z0-9]+)*" disabled={slugLocked}
            title="Letras minúsculas sem acento, números e hífens." value={form.slug}
            onChange={e => { setSlugTouched(true); setForm(v => ({ ...v, slug: e.target.value })); }} />
            <small>{slugLocked ? "Fixo depois da primeira publicação." : `/provas/${form.slug || "endereco-da-prova"}`}</small></label>
          <label>Disciplina<input required minLength={2} maxLength={60} value={form.subject} placeholder="Ex.: Matemática" onChange={e => setForm(v => ({ ...v, subject: e.target.value }))} /></label>
          <label>Ano/série<input maxLength={60} value={form.grade} placeholder="Ex.: 9º ano" onChange={e => setForm(v => ({ ...v, grade: e.target.value }))} /></label>
          <label>Banca<input maxLength={80} value={form.board} placeholder="Ex.: INEP" onChange={e => setForm(v => ({ ...v, board: e.target.value }))} /></label>
          <label>Ano da prova<input type="number" min={1950} max={2100} step={1} value={form.examYear} onChange={e => setForm(v => ({ ...v, examYear: e.target.value }))} /></label>
          <label className="product-form-wide">Descrição (opcional)<textarea maxLength={2000} value={form.description} onChange={e => setForm(v => ({ ...v, description: e.target.value }))} /></label>
          <button>{busy && !phase ? "Salvando..." : exam ? "Salvar alterações" : "Criar rascunho"}</button>
        </fieldset>
      </form>
      {detail && exam ? <>
        {!archived ? <form className="material-upload" onSubmit={sendFile}>
          <fieldset disabled={busy}><legend>Arquivos da prova</legend>
            <label>Tipo de envio<select value={kind} onChange={e => { setKind(e.target.value as "PDF" | "COVER"); setFile(null); uploadId.current = null; }}>
              <option value="PDF">PDF da prova · até 20 MiB</option><option value="COVER">Capa (foto) · até 5 MiB</option></select></label>
            <label className="upload-dropzone">{file ? file.name : "Selecione o arquivo"}<input ref={fileInput} key={kind} type="file"
              accept={kind === "PDF" ? ".pdf,application/pdf" : ".jpg,.jpeg,.png,.webp,image/jpeg,image/png,image/webp"}
              onChange={e => { setFile(e.target.files?.[0] || null); uploadId.current = null; }} /></label>
            <p>O PDF fica em área privada e só é entregue ao aluno depois do anúncio, por um link que vale 60 segundos. Envie apenas provas próprias ou de uso livre.</p>
            <button disabled={!file || busy}>Enviar {kind === "PDF" ? "PDF" : "capa"}</button>
          </fieldset>
          {phase ? <div className="upload-progress" role="status"><p>{phase}</p><progress max="100" value={progress} aria-label="Progresso do envio" /><span>{progress}% enviado</span></div> : null}
        </form> : <p>Prova arquivada: histórico preservado e novas edições bloqueadas.</p>}
        <div className="publication-actions"><p>{current ? `PDF atual: versão ${current.version}${current.pages ? ` · ${current.pages} página(s)` : ""} · pronto` : "Envie um PDF para liberar a publicação."}</p>
          {!archived && !exam.cover_url ? <p>Sem capa: a página mostrará uma imagem padrão com a disciplina.</p> : null}
          {!archived ? <><button disabled={busy || !current || exam.state === "PUBLISHED"} onClick={() => changeState("PUBLISHED")}>Publicar</button>
            <button disabled={busy || exam.state !== "PUBLISHED"} onClick={() => changeState("UNPUBLISHED")}>Despublicar</button>
            <button disabled={busy} onClick={() => changeState("ARCHIVED")}>Arquivar</button></> : null}</div>
        <details className="version-history" open><summary>Histórico de versões · {detail.files.length}</summary>
          {detail.files.length ? detail.files.map(v => <div key={v.id}><strong>v{v.version} {v.is_current ? "· atual" : ""}</strong>
            <span>{fileLabels[v.validation_status]} · {(v.size_bytes / 1024 / 1024).toFixed(2)} MiB · {new Date(v.created_at).toLocaleDateString("pt-BR")}</span></div>) : <p>Nenhum PDF enviado.</p>}
        </details>
        {detail.uploads.some(u => u.state !== "VALIDATED") ? <details className="version-history"><summary>Envios não concluídos</summary>
          {detail.uploads.filter(u => u.state !== "VALIDATED").map(u => <div key={u.id}><strong>{u.original_name}</strong><span>{fileLabels[u.state]}{u.rejection_reason ? ` · ${u.rejection_reason}` : ""}</span>
            {u.state === "UPLOADING" && !archived ? <div className="catalog-toolbar"><button disabled={busy} onClick={() => pendingAction(u.id, "finalize")}>Concluir envio</button><button disabled={busy} onClick={() => pendingAction(u.id, "cancel")}>Cancelar envio</button></div> : null}</div>)}
        </details> : null}
      </> : <p className="catalog-hint">Salve o rascunho para enviar o PDF e a capa.</p>}
    </div>
    <h3 className="catalog-list-title">Suas provas</h3>
    <div className="catalog-list-filter">
      <label><input type="checkbox" checked={includeArchived} disabled={busy || loading} onChange={event => showArchived(event.target.checked)} />Mostrar provas arquivadas</label>
      <p>Contadores: anúncios iniciados · concluídos · sem anúncio disponível · downloads. Nenhum dado de aluno é exibido.</p>
    </div>
    {loading ? <p role="status">Carregando provas...</p> : <div className="product-list">{exams.map(e => <article key={e.id} className={exam?.id === e.id ? "selected" : ""}>
      {e.cover_url ? <img src={e.cover_url} alt="" loading="lazy" referrerPolicy="no-referrer" /> : <div className="cover-placeholder" aria-hidden="true">{e.subject.slice(0, 2).toUpperCase()}</div>}
      <div><p className="eyebrow">{examStateLabels[e.state]} · {e.subject}{e.grade ? ` · ${e.grade}` : ""}{e.exam_year ? ` · ${e.exam_year}` : ""}</p><h3>{e.title}</h3>
        <p>{e.stats ? `${e.stats.started} iniciados · ${e.stats.granted} concluídos · ${e.stats.noFill} sem anúncio · ${e.stats.downloads} downloads` : ""}</p>
        <button disabled={busy} onClick={() => open(e.id)}>Gerenciar prova</button></div>
    </article>)}</div>}
    {!loading && !total && !error ? <p>{includeArchived ? "Nenhuma prova cadastrada." : "Nenhuma prova em uso. Crie um rascunho ou marque a opção acima para ver as arquivadas."}</p> : null}
    {total ? <nav className="pagination" aria-label="Páginas de provas"><button disabled={busy || loading || page === 1} onClick={() => setPage(v => v - 1)}>Anterior</button><span>{page} de {Math.max(1, Math.ceil(total / 20))} · {total} provas</span><button disabled={busy || loading || page * 20 >= total} onClick={() => setPage(v => v + 1)}>Próxima</button></nav> : null}
  </section>;
}
