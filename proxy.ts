import { type NextRequest } from "next/server";
import { updateSession } from "@/utils/supabase/middleware";
import { EXAM_PAGE_PATTERN, examPageSecurityPolicy } from "./config/security-headers.mjs";

export async function proxy(request: NextRequest) {
  // Exam detail pages load Google's rewarded ad, which requires a per-request nonce (see security-headers.mjs).
  // Next.js reads the nonce from this request header and applies it to its own scripts.
  if (EXAM_PAGE_PATTERN.test(request.nextUrl.pathname)) {
    const nonce = Buffer.from(crypto.randomUUID()).toString("base64");
    const policy = examPageSecurityPolicy(nonce);
    request.headers.set("Content-Security-Policy", policy);
    request.headers.set("x-nonce", nonce);
    const response = await updateSession(request);
    response.headers.set("Content-Security-Policy", policy);
    return response;
  }
  return updateSession(request);
}

export const config = {
  matcher: ["/perfil/:path*", "/admin/:path*", "/carrinho/:path*", "/pedidos/:path*", "/meus-materiais/:path*", "/materiais/:path*", "/provas/:path*", "/provas", "/api/:path*", "/auth/:path*", "/login", "/cadastro"],
};
