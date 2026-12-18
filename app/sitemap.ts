import type { MetadataRoute } from "next";
import { publicSitemap } from "@/lib/seo";
import { examsSitemap } from "@/lib/exams-sitemap";

export const revalidate = 3600;

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  return [...publicSitemap(), ...await examsSitemap()];
}
