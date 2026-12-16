// Contract between the download button and whatever shows the rewarded ad.
// Etapa 3 ships a simulated provider; etapa 4 adds Google Publisher Tag behind the same contract.
export type AdResult = "GRANTED" | "NO_FILL" | "CLOSED";
export type AdMode = "simulated" | "simulated-no-fill";

// Waits so that completion never reaches the server before its minimum gap (5 s by default).
export function remainingWait(startedAt: number, minSeconds: number, now = Date.now()) {
  return Math.max(0, startedAt + minSeconds * 1000 + 250 - now);
}
