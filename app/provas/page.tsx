import Link from "next/link";
import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { ArrowUp, ArrowUpRight } from "lucide-react";
import { pagination } from "@/lib/schemas";
import { publicPageMetadata } from "@/lib/seo";
import { examsEnabled, parseExamFilters, examsHref, EXAMS_PAGE_SIZE } from "@/lib/exams-contract";
import { listPublishedExams, examFilterOptions } from "@/lib/exams-public";
import ExamCover from "./exam-cover";
import "../materiais/catalog.css";
import "./provas.css";

type Search = Promise<Record<string, string | string[] | undefined>>;

export async function generateMetadata({ searchParams }: { searchParams: Search }): Promise<Metadata> {
  const filters = parseExamFilters(await searchParams);
  const href = examsHref(filters, pagination(filters.page || null, EXAMS_PAGE_SIZE).page);
  return publicPageMetadata(href === "/provas" ? "/provas" : href as `/provas?${string}`,
    "Provas gratuitas em PDF | Teorema da Educação",
    "Baixe provas em PDF gratuitamente. Escolha a prova, assista a um anúncio rápido e faça o download.");
}

export default async function ExamsPage({ searchParams }: { searchParams: Search }) {
  if (!examsEnabled(process.env)) notFound();
  const filters = parseExamFilters(await searchParams);
  const { page } = pagination(filters.page || null, EXAMS_PAGE_SIZE);
  const [result, options] = await Promise.all([
    listPublishedExams(filters, page).catch(() => null),
    examFilterOptions(),
  ]);
  const filtered = Boolean(filters.disciplina || filters.serie || filters.banca || filters.ano);
  const select = (name: "disciplina" | "serie" | "banca" | "ano", label: string, values: string[]) =>
    <label>{label}<select name={name} defaultValue={filters[name] || ""}>
      <option value="">Todas</option>
      {values.map(value => <option key={value} value={value}>{value}</option>)}
    </select></label>;

  return <main className="materials-page">
    <header className="materials-header">
      <Link className="materials-brand" href="/">Teorema <em>da Educação</em></Link>
      <Link className="materials-back" href="/">Voltar ao início <span><ArrowUpRight className="ui-icon" size={16} aria-hidden="true" /></span></Link>
    </header>

    <section className="materials-hero">
      <p className="eyebrow blue-text">Provas gratuitas</p>
      <h1>Pratique com <em>provas reais</em>.</h1>
      <p>Escolha a prova, assista a um anúncio rápido e baixe o PDF. É grátis: basta estar com a sua conta conectada.</p>
    </section>

    <section className="materials-catalog" aria-labelledby="exams-title">
      <div className="materials-section-heading">
        <p className="eyebrow blue-text">Provas</p>
        <h2 id="exams-title">Encontre a prova certa para o seu estudo.</h2>
      </div>

      <form className="exams-filters" method="get" action="/provas" aria-label="Filtrar provas">
        {select("disciplina", "Disciplina", options.subjects)}
        {select("serie", "Ano/série", options.grades)}
        {select("banca", "Banca", options.boards)}
        {select("ano", "Ano da prova", options.years)}
        <div className="exams-filter-actions"><button type="submit">Filtrar</button>{filtered ? <Link href="/provas">Limpar</Link> : null}</div>
      </form>

      {!result && <p role="alert">Não foi possível carregar as provas. <Link href="/provas">Tentar novamente</Link></p>}
      {result && !result.items.length && <div className="catalog-empty">
        <h3>{filtered ? "Nenhuma prova com esses filtros." : page > 1 ? "Nenhuma prova nesta página." : "Novas provas estão a caminho."}</h3>
        <p>{filtered ? "Tente outra combinação ou limpe os filtros." : "Volte em breve para conferir as provas disponíveis."}</p>
        {filtered || page > 1 ? <Link href="/provas">Ver todas as provas</Link> : null}
      </div>}
      {result && result.items.length ? <div className="exams-grid">
        {result.items.map((exam, index) => <article key={exam.id} className="catalog-product">
          <Link className="exam-card-link" href={`/provas/${exam.slug}`} aria-label={`Ver ${exam.title}`}>
            <ExamCover src={exam.cover_url} title={exam.title} subject={exam.subject} priority={index < 3} />
          </Link>
          <div className="catalog-product-body">
            <p className="exam-meta">{[exam.subject, exam.grade, exam.board, exam.exam_year].filter(Boolean).join(" · ")}</p>
            <h3><Link className="exam-card-link" href={`/provas/${exam.slug}`}>{exam.title}</Link></h3>
            {exam.description ? <p className="catalog-description">{exam.description.length > 180 ? `${exam.description.slice(0, 177)}...` : exam.description}</p> : null}
            <div className="catalog-product-bottom"><Link className="catalog-add" href={`/provas/${exam.slug}`}>Ver e baixar</Link></div>
          </div>
        </article>)}
      </div> : null}
      {result && result.total > EXAMS_PAGE_SIZE ? <nav className="pagination" aria-label="Páginas de provas">
        {page > 1 && <Link href={examsHref(filters, page - 1)}>Anterior</Link>}
        <span>Página {page} de {Math.ceil(result.total / EXAMS_PAGE_SIZE)}</span>
        {page * EXAMS_PAGE_SIZE < result.total && <Link href={examsHref(filters, page + 1)}>Próxima</Link>}
      </nav> : null}
    </section>

    <footer className="materials-footer">
      <span>© 2026 Teorema da Educação</span>
      <span>Feito com propósito.</span>
      <Link href="/privacidade">Política de Privacidade</Link>
      <Link href="/">Voltar ao início <ArrowUp className="ui-icon" size={14} aria-hidden="true" /></Link>
    </footer>
  </main>;
}
