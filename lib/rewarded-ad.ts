import { z } from "zod";

// Contract between the download button and whatever shows the rewarded ad.
export type AdResult = "GRANTED" | "NO_FILL" | "CLOSED";
// gpt: Google Publisher Tag rewarded ad · simulated: 5 s countdown (tests) · simulated-no-fill: no ad (tests)
// unavailable: Production without an ad unit; the download is released as NO_FILL (decision of 13/12/2026).
export type AdMode = "gpt" | "simulated" | "simulated-no-fill" | "unavailable";
export type AdConfig = { mode: AdMode; adUnit: string | null };

// Google's public sample unit for rewarded web ads; it only ever serves test creatives.
export const GOOGLE_TEST_REWARDED_UNIT = "/22639388115/rewarded_web_example";
export const GPT_SCRIPT_URL = "https://securepubads.g.doubleclick.net/tag/js/gpt.js";
const adUnitSchema = z.string().regex(/^\/\d{4,12}(\/[A-Za-z0-9_.-]{1,100}){1,5}$/);

type Env = Readonly<{ NODE_ENV?: string; VERCEL_ENV?: string; TEOREMA_REWARDED_AD_UNIT?: string }>;
export function rewardedAdConfig(env: Env, testSwitch?: string | string[]): AdConfig {
  const production = env.VERCEL_ENV ? env.VERCEL_ENV === "production" : env.NODE_ENV === "production";
  const testSwitchValue = Array.isArray(testSwitch) ? testSwitch[0] : testSwitch;
  // Test switches exist only in Preview and local development, never in Production.
  if (!production && testSwitchValue === "sem-estoque") return { mode: "simulated-no-fill", adUnit: null };
  if (!production && testSwitchValue === "simulado") return { mode: "simulated", adUnit: null };
  const configured = adUnitSchema.safeParse(env.TEOREMA_REWARDED_AD_UNIT?.trim());
  if (configured.success) return { mode: "gpt", adUnit: configured.data };
  // Never serve Google's test unit in Production: without a real unit there is simply no ad.
  return production ? { mode: "unavailable", adUnit: null } : { mode: "gpt", adUnit: GOOGLE_TEST_REWARDED_UNIT };
}

// Waits so that completion never reaches the server before its minimum gap (5 s by default).
export function remainingWait(startedAt: number, minSeconds: number, now = Date.now()) {
  return Math.max(0, startedAt + minSeconds * 1000 + 250 - now);
}
