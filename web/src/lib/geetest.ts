/**
 * Bambu's sign-in sometimes wants a GeeTest "robot check" (PARSEC-T-21.8). Bambu hands back a challenge; this loads
 * GeeTest's own widget for the person to solve, and returns the result for Parsec to pass on to Bambu. Parsec never
 * solves it — a person does, in the little window GeeTest draws.
 */

export interface CaptchaChallenge {
  captchaId: string;
  apiServers?: string[];
  staticServers?: string[];
}
export interface CaptchaSolution {
  captchaId: string;
  lotNumber: string;
  captchaOutput: string;
  passToken: string;
  genTime: string;
}

interface Gt4 {
  onReady(f: () => void): Gt4;
  onSuccess(f: () => void): Gt4;
  onError(f: (e: unknown) => void): Gt4;
  onClose(f: () => void): Gt4;
  showCaptcha(): void;
  getValidate(): { lot_number: string; captcha_output: string; pass_token: string; gen_time: string } | undefined;
  destroy?(): void;
}
declare global {
  interface Window {
    initGeetest4?: (config: Record<string, unknown>, callback: (captcha: Gt4) => void) => void;
  }
}

const SRC = "https://static.geetest.com/v4/gt4.js";
let loading: Promise<void> | null = null;

function loadScript(): Promise<void> {
  if (window.initGeetest4) return Promise.resolve();
  if (loading) return loading;
  loading = new Promise<void>((resolve, reject) => {
    const s = document.createElement("script");
    s.src = SRC;
    s.async = true;
    s.onload = () => resolve();
    s.onerror = () => {
      loading = null;
      reject(new Error("Couldn't load Bambu's robot check (static.geetest.com). Check your connection or any content blocker, then try again."));
    };
    document.head.appendChild(s);
  });
  return loading;
}

/** Show Bambu's robot check and resolve with the solved result. Rejects with "closed" if the person dismisses it. */
export async function solveCaptcha(challenge: CaptchaChallenge): Promise<CaptchaSolution> {
  await loadScript();
  const init = window.initGeetest4;
  if (!init) throw new Error("Bambu's robot check didn't load; try again.");
  return new Promise<CaptchaSolution>((resolve, reject) => {
    init({ captchaId: challenge.captchaId, product: "bind", language: "en-us" }, (captcha) => {
      captcha
        .onSuccess(() => {
          const v = captcha.getValidate() as ({ lot_number: string; captcha_output: string; pass_token: string; gen_time: string; isOffline?: boolean } | undefined);
          captcha.destroy?.();
          if (!v) {
            reject(new Error("The robot check didn't finish; try again."));
            return;
          }
          // Offline mode means GeeTest couldn't reach its servers and "passed" with a dummy token Bambu won't accept.
          if (v.isOffline) {
            reject(new Error("Bambu's robot check couldn't reach its own servers, so it couldn't confirm you. Reload and try again, and turn off any content or ad blocker for this page."));
            return;
          }
          resolve({ captchaId: challenge.captchaId, lotNumber: v.lot_number, captchaOutput: v.captcha_output, passToken: v.pass_token, genTime: v.gen_time });
        })
        .onError(() => reject(new Error("Bambu's robot check hit an error; try again.")))
        .onClose(() => reject(new Error("closed")));
      captcha.onReady(() => captcha.showCaptcha());
    });
  });
}
