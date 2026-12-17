export function securityHeaders(env?: Record<string, string | undefined>): { key: string; value: string }[];
export function headerRules(env?: Record<string, string | undefined>): { source: string; headers: { key: string; value: string }[] }[];
export const EXAM_PAGE_PATTERN: RegExp;
export function examPageSecurityPolicy(nonce: string, env?: Record<string, string | undefined>): string;
