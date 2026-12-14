import { test, expect, Page } from '@playwright/test';
import * as fs from 'fs';
import * as path from 'path';

/**
 * CodeCaptcha (ALTCHA-style) layout diagnostic. Measures whether the refresh
 * ("try different style") button is vertically centered against the challenge
 * content, in BOTH the math state (no speaker button) and the text/complex
 * state (speaker button present). Report-only — no app behavior changed.
 *
 * Sign-up no longer shows CodeCaptcha (it shows the server's ALTCHA widget, or
 * nothing), so the diagnostic opens the guest dialog on the sign-in page, the
 * one place the app still shows it (#353).
 */
const OUT = path.resolve(process.cwd(), 'test-artifacts/captcha');

async function measure(page: Page) {
  return page.evaluate(() => {
    const refresh = document.querySelector('button[title="Try different style"]') as HTMLElement | null;
    // Look only inside the captcha's own panel: the page around it has other canvases.
    const root = (refresh?.closest('.rounded-xl') ?? document) as ParentNode;
    const speaker = root.querySelector('button[title="Listen to code"]') as HTMLElement | null;
    // the challenge box (the bordered panel) and the math number / canvas
    const num = [...root.querySelectorAll('p')].find((p) => /=\s*\?/.test(p.textContent || '')) as HTMLElement | null;
    const canvas = root.querySelector('canvas') as HTMLElement | null;
    const content = (num ?? canvas) as HTMLElement | null;
    // Start above the button: it carries rounded-lg itself, so closest() would return it.
    const box = refresh?.parentElement?.closest('.rounded-lg') as HTMLElement | null;
    const c = (el: HTMLElement | null) => { if (!el) return null; const r = el.getBoundingClientRect(); return { top: Math.round(r.top), bottom: Math.round(r.bottom), cy: Math.round(r.top + r.height / 2), h: Math.round(r.height) }; };
    return {
      style: num ? 'math' : (canvas ? 'image' : 'unknown'),
      hasSpeaker: !!speaker,
      refresh: c(refresh),
      content: c(content),
      panel: c(box),
    };
  });
}

test.describe('captcha layout diagnostic @geometry', () => {
  test('refresh button vertical centering (math vs speaker state)', async ({ page }) => {
    fs.mkdirSync(OUT, { recursive: true });
    await page.setViewportSize({ width: 1280, height: 900 });
    // The sign-in page reads the guest dialog's Turnstile key from the API's /config.
    const configResponse = page.waitForResponse((r) => new URL(r.url()).pathname === '/config', { timeout: 15000 }).catch(() => null);
    await page.goto('/login');
    const guest = page.getByRole('button', { name: 'Continue as Guest', exact: true });
    await guest.waitFor({ timeout: 15000 });
    // The button is enabled until the server's settings arrive, so let them load
    // before asking whether an administrator turned guests off.
    await page.waitForLoadState('networkidle', { timeout: 15000 }).catch(() => {});
    test.skip(!(await guest.isEnabled()), `guest access is off here (${await guest.getAttribute('title') ?? 'button disabled'}), and the guest dialog is the one place the app shows CodeCaptcha`);
    await guest.click({ timeout: 15000 });
    const dialog = page.getByTestId('guest-dialog-content');
    await dialog.waitFor({ timeout: 15000 });
    // Offline mode shows no challenge, and a Turnstile site key shows Turnstile
    // instead (GuestModeDialog.tsx). Skip only for those, so that CodeCaptcha
    // missing on any other stack still fails.
    const config = await (await configResponse)?.json().catch(() => null);
    const turnstile = typeof config?.guest?.turnstileSiteKey === 'string';
    const offline = await dialog.getByText('without an account or an internet connection').isVisible();
    test.skip(turnstile || offline, `the guest dialog shows ${turnstile ? 'Turnstile' : 'no challenge (offline mode)'} here, not CodeCaptcha`);
    await dialog.locator('button[title="Try different style"]').waitFor({ timeout: 15000 });

    const results: any[] = [];
    // State 1: as first shown (math, no speaker)
    let m = await measure(page);
    await page.screenshot({ path: path.join(OUT, `state-${m.style}-speaker${m.hasSpeaker}.png`), clip: m.panel ? { x: 0, y: Math.max(0, m.panel.top - 20), width: 1280, height: m.panel.h + 40 } : undefined }).catch(() => {});
    results.push(m);

    // Click refresh until we land on an image/text style (speaker appears), to
    // compare. Bounded so we don't loop forever if RNG keeps picking math.
    for (let i = 0; i < 12 && !(results.find((r) => r.hasSpeaker)); i++) {
      await page.locator('button[title="Try different style"]').click();
      await page.waitForTimeout(500);
      const cur = await measure(page);
      if (cur.style !== results[results.length - 1].style || cur.hasSpeaker !== results[results.length - 1].hasSpeaker) {
        await page.screenshot({ path: path.join(OUT, `state-${cur.style}-speaker${cur.hasSpeaker}.png`), clip: cur.panel ? { x: 0, y: Math.max(0, cur.panel.top - 20), width: 1280, height: cur.panel.h + 40 } : undefined }).catch(() => {});
        results.push(cur);
      }
    }

    const report = results.map((r) => ({
      style: r.style,
      hasSpeaker: r.hasSpeaker,
      refreshCy: r.refresh?.cy,
      contentCy: r.content?.cy,
      panelCy: r.panel?.cy,
      refreshVsContent: r.refresh && r.content ? r.refresh.cy - r.content.cy : null,
      refreshVsPanel: r.refresh && r.panel ? r.refresh.cy - r.panel.cy : null,
    }));
    fs.writeFileSync(path.join(OUT, 'report.json'), JSON.stringify(report, null, 2));
    // eslint-disable-next-line no-console
    for (const r of report) console.log('[captcha] ' + JSON.stringify(r));

    expect(report.length, 'measured at least the math state').toBeGreaterThan(0);
  });
});
