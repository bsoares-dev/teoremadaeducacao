import Link from "next/link";
import Script from "next/script";
import { headers } from "next/headers";
import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { ArrowUp, ArrowUpRight } from "lucide-react";
import { publicPageMetadata } from "@/lib/seo";
import { getAuth } from "@/lib/auth";
import { examsEnabled } from "@/lib/exams-contract";
import { getPublishedExam } from "@/lib/exams-public";
import { rewardedAdConfig, GPT_SCRIPT_URL } from "@/lib/rewarded-ad";
import ExamCover from "../exam-cover";
import ExamDownload from "../exam-download";
import "../../materiais/catalog.css";
import "../provas.css";

type Props = { params: Promise<{ slug: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { slug } = await params;
  const exam = examsEnabled(process.env) ? await getPublishedExam(slug).catch(() => null) : null;
  if (!exam) return { title: "Prova não encontrada | Teorema da Educação", robots: { index: false, follow: false } };
  return publicPageMetadata(`/provas/${exam.slug}`, `${exam.title} | Provas gratuitas | Teorema da Educação`,
    exam.description ? exam.description.slice(0, 155) : `Baixe ${exam.title} em PDF gratuitamente no Teorema da Educação.`);
}

export default async function ExamPage({ params, searchParams }: Props) {
  if (!examsEnabled(process.env)) notFound();
  const { slug } = await params;
  const exam = await getPublishedExam(slug);
  if (!exam) notFound();
  const { user } = await getAuth();
  // ?anuncio=sem-estoque|simulado are test switches honored only outside Production.
  const ad = rewardedAdConfig(process.env, (await searchParams).anuncio);
  // gpt.js loads only for signed-in students, with this request's nonce (see proxy.ts).
  const nonce = (await headers()).get("x-nonce") || undefined;
  const details = [["Disciplina", exam.subject], ["Ano/série", exam.grade], ["Banca", exam.board], ["Ano da prova", exam.exam_year ? String(exam.exam_year) : null]]
    .filter((row): row is [string, string] => Boolean(row[1]));

  return <main className="materials-page">
    <header className="materials-header">
      <Link className="materials-brand" href="/">Teorema <em>da Educação</em></Link>
      <Link className="materials-back" href="/provas">Todas as provas <span><ArrowUpRight className="ui-icon" size={16} aria-hidden="true" /></span></Link>
    </header>

    <article className="exam-detail">
      <div className="catalog-product"><ExamCover src={exam.cover_url} title={exam.title} subject={exam.subject} priority /></div>
      <div>
        <Link className="exam-back" href="/provas">← Voltar às provas</Link>
        <p className="eyebrow blue-text">Prova gratuita · PDF</p>
        <h1>{exam.title}</h1>
        {details.length ? <dl>{details.map(([label, value]) => <div key={label} style={{ display: "contents" }}><dt>{label}</dt><dd>{value}</dd></div>)}</dl> : null}
        {exam.description ? <p className="catalog-description">{exam.description}</p> : null}
        <ExamDownload examId={exam.id} slug={exam.slug} title={exam.title} signedIn={Boolean(user)} ad={ad} />
        {user && ad.mode === "gpt" ? <Script src={GPT_SCRIPT_URL} strategy="afterInteractive" nonce={nonce} /> : null}
      </div>
    </article>

    <footer className="materials-footer">
      <span>© 2026 Teorema da Educação</span>
      <span>Feito com propósito.</span>
      <Link href="/">Voltar ao início <ArrowUp className="ui-icon" size={14} aria-hidden="true" /></Link>
    </footer>
  </main>;
}
