import { test, expect, Page, Locator } from '@playwright/test';
import { createItem, enterWorkspace } from '../../lib/journeys/workspace';
import { withTouchContacts, type TouchPoint } from '../../lib/journeys/touchContacts';

/**
 * JOURNEY zoom over controls (#349): the small buttons that float over the graph
 * (Fit, Lock, the layout, organize and minimap buttons) cover part of the
 * canvas, and on a phone they sit at the edge where one finger of a pinch often
 * lands. A wheel or a pinch that starts on one zooms the graph as it does on
 * bare canvas; a tap still does the button's job. Panels with their own content
 * (the minimap) keep their gestures.
 *
 * Before #349: a wheel over a button left the camera where it was (k 1.25 →
 * 1.25), a pinch with both fingers on the phone's control column zoomed nothing
 * (0.60 → 0.60), and a pinch whose second finger landed on a control panned the
 * graph 40 px instead of zooming.
 */

const scale = (page: Page) => page.evaluate(() => {
  const t = document.querySelector('.graph-container svg g.main-graph-group')?.getAttribute('transform') ?? '';
  return Number(/scale\(([^)]+)\)/.exec(t)?.[1] ?? 1);
});
const pageZoom = (page: Page) => page.evaluate(() => visualViewport?.scale ?? 1);

/** Frame the graph again, so each gesture starts from the same camera. Every
 * gesture here zooms out, which a framed graph of two items has room for. */
async function reset(page: Page) {
  await page.evaluate(() => (window as any).triggerZoomToFit?.());
  await page.waitForTimeout(700);
}

async function centreOf(target: Locator): Promise<TouchPoint> {
  const box = (await target.boundingBox())!;
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

/** The opted-in buttons a person can see here: the phone column's buttons, or the desktop ones. */
async function controls(page: Page) {
  const found: { name: string; target: Locator }[] = [];
  for (const target of await page.locator('[data-graph-zoom-through]').filter({ visible: true }).all()) {
    const buttons = await target.locator('button').filter({ visible: true }).all();
    for (const button of buttons.length ? buttons : [target])
      found.push({ name: (await button.getAttribute('aria-label')) || (await button.getAttribute('title')) || (await button.innerText()) || 'control', target: button });
  }
  return found;
}

/** The nearest point on bare canvas at least 80 px from (x, y), for a finger
 * that lands before the one on the control. */
async function canvasBeside(page: Page, at: TouchPoint): Promise<TouchPoint> {
  const point = await page.evaluate(({ x, y }) => {
    const svg = document.querySelector('.graph-container > svg');
    for (let r = 80; r < 400; r += 20)
      for (let a = 0; a < 360; a += 30) {
        const px = x + r * Math.cos(a * Math.PI / 180), py = y + r * Math.sin(a * Math.PI / 180);
        const hit = px > 2 && px < innerWidth - 2 && py > 2 && py < innerHeight - 2 ? document.elementFromPoint(px, py) : null;
        if (hit && svg?.contains(hit) && !hit.closest('g.node, .edge-label-group')) return { x: px, y: py };
      }
    return null;
  }, at);
  if (!point) throw new Error(`no bare canvas within 400 px of ${Math.round(at.x)},${Math.round(at.y)}`);
  return point;
}

/** A pinch: `first` fingers down, then optionally the full set `both`, then
 * nine moves; `at(t)` gives the fingers at t = 1/9 .. 1. */
async function pinch(page: Page, first: TouchPoint[], both: TouchPoint[] | null, at: (t: number) => TouchPoint[]) {
  await withTouchContacts(page, first, async send => {
    if (both) { await send('touchStart', both); await page.waitForTimeout(30); }
    for (let step = 1; step <= 9; step++) { await send('touchMove', at(step / 9)); await page.waitForTimeout(30); }
  });
}
const toward = (from: TouchPoint, to: TouchPoint, t: number) => ({ x: from.x + (to.x - from.x) * t, y: from.y + (to.y - from.y) * t });

test('JOURNEY zoom over controls: a wheel or pinch that starts on a floating button zooms the graph', async ({ page }) => {
  test.setTimeout(180_000);
  await enterWorkspace(page);
  await createItem(page, 'Alpha');
  await createItem(page, 'Beta');
  await reset(page);
  const touch = await page.evaluate(() => matchMedia('(pointer: coarse)').matches);
  const found = await controls(page);
  expect(found.length, 'floating graph controls are on screen').toBeGreaterThan(0);

  for (const { name, target } of found) {
    await reset(page);
    const at = await centreOf(target);
    const before = await scale(page);
    if (!touch) {
      await page.mouse.move(at.x, at.y);
      await page.mouse.wheel(0, 240);
      await page.waitForTimeout(400);
      expect(await scale(page), `a wheel notch over "${name}" zooms out (k ${before} →)`).toBeLessThan(before / 1.2);
      continue;
    }
    // Both fingers start on the button, 32 px apart, and close to 6 px.
    const left = { x: at.x - 16, y: at.y }, right = { x: at.x + 16, y: at.y };
    await pinch(page, [left, right], null, t => [toward(left, { x: at.x - 3, y: at.y }, t), toward(right, { x: at.x + 3, y: at.y }, t)]);
    expect(await scale(page), `a pinch with both fingers starting on "${name}" zooms out (k ${before} →)`).toBeLessThan(before / 1.2);
    expect(await pageZoom(page), 'the browser page did not zoom instead').toBeCloseTo(1, 2);

    // One finger on the canvas, then one on the button: the canvas finger
    // pinches toward the still button finger.
    const canvas = await canvasBeside(page, at);
    await reset(page);
    let start = await scale(page);
    const meet = toward(canvas, at, 0.6);
    await pinch(page, [canvas], [canvas, at], t => [toward(canvas, meet, t), at]);
    expect(await scale(page), `a pinch whose second finger lands on "${name}" zooms out (k ${start} →)`).toBeLessThan(start / 1.5);
    expect(await pageZoom(page), 'the browser page did not zoom instead').toBeCloseTo(1, 2);

    // The button finger first, then one on the canvas, and only the button
    // finger moves. Its moves reach the svg only through the forwarding, and
    // before the fix they were dropped: k stayed put and d3's gesture stayed
    // open after the fingers lifted. (When both fingers move in one frame,
    // Chromium hands both to the svg's own touchmove, which hides this.)
    await reset(page);
    start = await scale(page);
    const reach = toward(at, canvas, 0.6);
    await pinch(page, [at], [at, canvas], t => [toward(at, reach, t), canvas]);
    expect(await scale(page), `a pinch that starts on "${name}" and moves that finger zooms out (k ${start} →)`).toBeLessThan(start / 1.5);
    expect(await pageZoom(page), 'the browser page did not zoom instead').toBeCloseTo(1, 2);
  }

  // A tap still belongs to the button.
  const lock = page.getByTestId('graph-lock-toggle');
  if (await lock.isVisible()) {
    await reset(page);
    const pressed = await lock.getAttribute('aria-pressed');
    const before = await scale(page);
    await lock.tap();
    await expect(lock, 'a tap on Lock still toggles it').not.toHaveAttribute('aria-pressed', pressed!);
    expect(await scale(page), 'a tap on Lock does not zoom').toBeCloseTo(before, 3);
    await lock.tap();
  }
  const layout = page.getByTestId('graph-layout-toggle');
  if (!touch && await layout.isVisible()) {
    const label = await layout.getAttribute('title');
    await layout.click();
    await expect(layout, 'a click on the layout button still toggles the layout').not.toHaveAttribute('title', label!);
    await layout.click();
  }

  // The minimap is a panel with its own content: a wheel over its header is not
  // passed to the graph (its map area zooms through its own handler).
  const header = page.getByTestId('mini-map-panel').getByText('Mini-Map', { exact: true });
  if (!touch && await header.isVisible()) {
    await reset(page);
    const before = await scale(page);
    const at = await centreOf(header);
    await page.mouse.move(at.x, at.y);
    await page.mouse.wheel(0, 240);
    await page.waitForTimeout(400);
    expect(await scale(page), 'a wheel over the minimap header leaves the graph alone').toBeCloseTo(before, 3);
  }
});
