// Supabase origins allowed for fetch and images; throws on a malformed project URL.
function supabaseSources(env) {
  const dev = env.NODE_ENV === "development";
  const connections = new Set(["'self'"]);
  const images = new Set(["'self'", "data:", "blob:"]);
  if (env.NEXT_PUBLIC_SUPABASE_URL) {
    const url = new URL(env.NEXT_PUBLIC_SUPABASE_URL);
    if (url.username || url.password || url.search || url.hash || url.pathname !== "/" ||
      (url.protocol !== "https:" && !(dev && url.protocol === "http:" && ["127.0.0.1", "localhost"].includes(url.hostname)))) {
      throw new Error("Origem Supabase inválida para a política de segurança.");
    }
    connections.add(url.origin); images.add(url.origin);
    if (url.hostname.endsWith(".supabase.co")) {
      connections.add(`https://${url.hostname.replace(/\.supabase\.co$/, ".storage.supabase.co")}`);
    }
  }
  // HMR only; never allow arbitrary WebSocket hosts in a production build.
  if (dev) { connections.add("ws://localhost:*"); connections.add("ws://127.0.0.1:*"); }
  return { dev, connections, images };
}

// Static CSP keeps public pages cacheable. Inline Next/React scripts are allowed;
// this is defense in depth, not a nonce-based/strict XSS policy.
export function securityHeaders(env = process.env) {
  const { dev, connections, images } = supabaseSources(env);
  const csp = [
    "default-src 'self'",
    `script-src 'self' 'unsafe-inline'${dev ? " 'unsafe-eval'" : ""}`,
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "font-src 'self' https://fonts.gstatic.com",
    `img-src ${[...images].join(" ")}`,
    `connect-src ${[...connections].join(" ")}`,
    "worker-src 'self' blob:", "frame-src 'none'", "object-src 'none'",
    "base-uri 'self'", "form-action 'self'", "frame-ancestors 'none'",
  ].join("; ");
  return [
    { key: "Content-Security-Policy", value: csp },
    ...baseHeaders,
  ];
}

const baseHeaders = [
    { key: "X-Content-Type-Options", value: "nosniff" },
    { key: "X-Frame-Options", value: "DENY" },
    { key: "Referrer-Policy", value: "no-referrer" },
    { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
];

// Exam detail pages (/provas/<slug>) run Google's rewarded ad. Google Publisher Tag supports only a
// strict, nonce-based policy because its domains change over time, so these pages get their own
// per-request policy from proxy.ts: scripts need the request nonce ('strict-dynamic' lets gpt.js load
// what it needs), and ad frames, images, media and pings may come from any https origin. The rest
// of the site keeps the static allowlist above; framing of our own pages stays forbidden everywhere.
export const EXAM_PAGE_PATTERN = /^\/provas\/[a-z0-9-]+$/;
export function examPageSecurityPolicy(nonce, env = process.env) {
  if (!/^[A-Za-z0-9+/=]{16,}$/.test(nonce)) throw new Error("Nonce inválido.");
  const { dev, connections, images } = supabaseSources(env);
  return [
    "default-src 'self'",
    `script-src 'nonce-${nonce}' 'strict-dynamic' 'unsafe-inline' 'unsafe-eval' https: http:`,
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "font-src 'self' https://fonts.gstatic.com",
    `img-src ${[...images].join(" ")} https:`,
    `connect-src ${[...connections].join(" ")} https:`,
    "frame-src https:", "media-src 'self' blob: https:",
    "worker-src 'self' blob:", "object-src 'none'",
    "base-uri 'self'", "form-action 'self'", "frame-ancestors 'none'",
    ...(dev ? [] : ["upgrade-insecure-requests"]),
  ].join("; ");
}

export function headerRules(env = process.env) {
  const privatePaths = ["/login", "/cadastro", "/perfil/:path*", "/admin/:path*", "/carrinho/:path*", "/pedidos/:path*", "/meus-materiais/:path*", "/auth/:path*", "/api/:path*"];
  return [
    // Static CSP everywhere except /provas/<slug>, whose nonce-based CSP is set per request in proxy.ts.
    { source: "/:path((?!provas/).*)", headers: securityHeaders(env) },
    { source: "/provas/:path+", headers: baseHeaders },
    ...privatePaths.map(source => ({ source, headers: [{ key: "X-Robots-Tag", value: "noindex, nofollow, noarchive" }] })),
    ...(env.VERCEL_ENV === "preview" || env.NODE_ENV === "development"
      ? [{ source: "/:path*", headers: [{ key: "X-Robots-Tag", value: "noindex, nofollow, noarchive" }] }] : []),
  ];
}
