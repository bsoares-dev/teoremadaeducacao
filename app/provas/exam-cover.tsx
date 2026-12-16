"use client";

import Image from "next/image";
import { useState } from "react";
import { FileText } from "lucide-react";

// Cover with a subject placeholder when there is no cover or it fails to load.
export default function ExamCover({ src, title, subject, priority = false }: { src: string | null; title: string; subject: string; priority?: boolean }) {
  const [failed, setFailed] = useState(false);
  return <div className="catalog-cover">{src && !failed
    ? <Image src={src} alt={`Capa de ${title}`} fill priority={priority} sizes="(max-width: 760px) 90vw, (max-width: 1050px) 45vw, 370px" onError={() => setFailed(true)} />
    : <div className="catalog-cover-fallback"><FileText size={44} aria-hidden="true" /><span>{subject}</span></div>}
    <span className="catalog-format">Prova · PDF gratuito</span>
  </div>;
}
