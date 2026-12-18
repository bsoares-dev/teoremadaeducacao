import { GPT_SCRIPT_URL, type AdResult } from "./rewarded-ad";

// Minimal typing of the Google Publisher Tag surface used here.
type Slot = { addService(service: PubAds): Slot };
type AdEvent = { slot: Slot; isEmpty?: boolean; makeRewardedVisible?: () => boolean };
type Listener = (event: AdEvent) => void;
type PubAds = { addEventListener(type: string, listener: Listener): PubAds; removeEventListener(type: string, listener: Listener): boolean };
type GoogleTag = {
  cmd: { push(callback: () => void): unknown };
  enums?: { OutOfPageFormat: { REWARDED: unknown } };
  defineOutOfPageSlot(path: string, format: unknown): Slot | null;
  pubads(): PubAds; enableServices(): void; display(slot: Slot): void; destroySlots(slots?: Slot[]): boolean;
  setConfig?(config: Record<string, unknown>): void;
};
declare global { interface Window { googletag?: GoogleTag } }

// gpt.js is injected only when the student starts a download, never on page load: no contact with
// Google before that click. The page's nonce authorizes it under the exam pages' strict CSP.
export function loadGpt(nonce?: string) {
  if (document.querySelector(`script[src="${GPT_SCRIPT_URL}"]`)) return;
  const script = document.createElement("script");
  script.src = GPT_SCRIPT_URL; script.async = true;
  if (nonce) script.nonce = nonce;
  document.head.appendChild(script);
}

/**
 * Requests one rewarded ad and resolves once:
 * GRANTED (reward granted, then closed) · CLOSED (declined or closed early) · NO_FILL (no ad, unsupported page,
 * script blocked or no answer within `readyTimeoutMs`). `offer` shows our own "watch an ad?" prompt when an ad is ready.
 * There is no server-side verification for web rewarded ads; the server applies its own soft checks.
 */
export function runRewardedAd(adUnit: string, offer: () => Promise<boolean>, readyTimeoutMs = 10000, nonce?: string): Promise<AdResult> {
  return new Promise(resolve => {
    const tag = (window.googletag = window.googletag || ({ cmd: [] } as unknown as GoogleTag));
    if (typeof document !== "undefined") loadGpt(nonce);
    const listeners: [string, Listener][] = [];
    let slot: Slot | null = null, granted = false, done = false;
    const finish = (result: AdResult) => {
      if (done) return;
      done = true; clearTimeout(timer);
      try {
        for (const [type, listener] of listeners) tag.pubads().removeEventListener(type, listener);
        if (slot) tag.destroySlots([slot]);
      } catch { /* GPT may be half-loaded; the result still stands. */ }
      resolve(result);
    };
    const timer = setTimeout(() => finish("NO_FILL"), readyTimeoutMs);
    tag.cmd.push(() => {
      if (done || !tag.enums) return finish("NO_FILL");
      // Cross-domain rendering, as Google requires for pages with a Content Security Policy.
      tag.setConfig?.({ safeFrame: { forceSafeFrame: true } });
      slot = tag.defineOutOfPageSlot(adUnit, tag.enums.OutOfPageFormat.REWARDED);
      if (!slot) return finish("NO_FILL"); // Page or device not eligible for rewarded ads.
      slot.addService(tag.pubads());
      const on = (type: string, listener: Listener) => { tag.pubads().addEventListener(type, listener); listeners.push([type, listener]); };
      on("slotRenderEnded", event => { if (event.slot === slot && event.isEmpty) finish("NO_FILL"); });
      on("rewardedSlotReady", event => {
        if (event.slot !== slot) return;
        clearTimeout(timer);
        void offer().then(accepted => {
          if (done) return;
          if (!accepted) return finish("CLOSED");
          if (!event.makeRewardedVisible?.()) finish("NO_FILL");
        });
      });
      on("rewardedSlotGranted", event => { if (event.slot === slot) granted = true; });
      on("rewardedSlotClosed", event => { if (event.slot === slot) finish(granted ? "GRANTED" : "CLOSED"); });
      tag.enableServices();
      tag.display(slot);
    });
  });
}
