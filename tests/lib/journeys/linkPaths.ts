import { test, expect, Page } from '@playwright/test';
import { cardBox, clickable, Item } from './workspace';

/**
 * Every way a person can connect one item to another, driven like a person:
 * real pointer events at what is on screen, no force clicks, no retry-until-pass.
 * Each path returns what it took (zoom steps, etc.) so reports can show friction.
 */
export type PathResult = { zoomIn?: number; zoomOut?: number; pans?: number };
export type LinkPath = { id: string; title: string; expectedType?: string; run: (page: Page, a: Item, b: Item) => Promise<PathResult> };


const isTouch = (page: Page) => page.evaluate(() => matchMedia('(pointer: coarse)').matches);

/** A tap on touch devices, a click otherwise: the way this device's person presses. */
async function press(page: Page, x: number, y: number) {
  if (await isTouch(page)) await page.touchscreen.tap(x, y);
  else await page.mouse.click(x, y);
}

/** Hold one finger still on (x, y) past the app's 500 ms long-press. */
async function longPress(page: Page, x: number, y: number) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] } as any);
  await page.waitForTimeout(800);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] } as any);
  await cdp.detach();
}

/** The point nearest (x, y) where a gesture lands on the bare canvas, not on a
 * card, a floating control or an overlay: a person pinches or scrolls where the
 * graph is exposed. A pinch over a floating button zooms too since #349 (its
 * own journey, zoom-over-controls), but a panel such as the minimap does not, and a
 * finger that starts on a card drags the card instead of zooming (reproduced:
 * k unchanged, card moved ~60-80 px a step). With reaches, the points that far
 * left and right of it must be bare canvas too, so neither finger of a pinch
 * starts or ends on a card, a control or off the screen. */
async function canvasPoint(page: Page, x: number, y: number, reaches: number[] = []) {
  return page.evaluate(({ x, y, reaches }) => {
    const host = document.querySelector('.graph-container')!;
    const svg = host.querySelector(':scope > svg');
    const view = visualViewport;
    const inView = (px: number, py: number) =>
      px >= (view?.offsetLeft ?? 0) + 2 && px <= (view?.offsetLeft ?? 0) + (view?.width ?? innerWidth) - 2 &&
      py >= (view?.offsetTop ?? 0) + 2 && py <= (view?.offsetTop ?? 0) + (view?.height ?? innerHeight) - 2;
    const inGraph = (px: number, py: number) => {
      const hit = inView(px, py) ? document.elementFromPoint(px, py) : null;
      return !!hit && !!svg && svg.contains(hit);
    };
    const bare = (px: number, py: number) => inGraph(px, py) && !document.elementFromPoint(px, py)!.closest('g.node, .edge-label-group');
    const fits = (px: number, py: number) => bare(px, py) && reaches.every(r => bare(px - r, py) && bare(px + r, py));
    if (fits(x, y)) return { x, y };
    const f = host.getBoundingClientRect();
    let best: { x: number; y: number } | null = null, bestDistance = Infinity;
    for (let px = f.left + 20; px < f.right - 20; px += 24)
      for (let py = f.top + 20; py < f.bottom - 20; py += 24) {
        const distance = Math.hypot(px - x, py - y);
        if (distance < bestDistance && fits(px, py)) { best = { x: px, y: py }; bestDistance = distance; }
      }
    return best;
  }, { x, y, reaches });
}

/** Finger distance from the pinch's centre at its start and end: each step zooms 1.6x. */
const PINCH_NEAR = 40, PINCH_FAR = 64;

/** One zoom step at (x, y): a mouse-wheel notch on desktop, a two-finger pinch on
 * touch. The pinch's contacts are placed explicitly:
 * Chromium's synthesized pinch puts its fingers 70-300 px above and below the
 * centre, depending on the device, where they can start on a card, a control or
 * off the screen while the centre is on bare canvas, and then nothing zooms. */
async function zoomStep(page: Page, atX: number, atY: number, direction: 'in' | 'out') {
  const before = await camera(page);
  let at: { x: number; y: number };
  // Read before the gesture: afterwards the graph has scaled round the centre,
  // and a pinch that started on bare canvas beside a card reads as a card.
  let startedOn = '';
  const where = async (fingers: number[]) => {
    const contacts = [];
    for (const r of fingers) for (const dx of [-r, r]) contacts.push(`${dx > 0 ? '+' : ''}${dx}: ${await landsOn(page, at.x + dx, at.y)}`);
    startedOn = `${await landsOn(page, at.x, at.y)}${contacts.length ? '; fingers ' + contacts.join(', ') : ''}`;
  };
  if (await isTouch(page)) {
    const point = await canvasPoint(page, atX, atY, [PINCH_NEAR, PINCH_FAR]);
    // Pinching at the target instead would start a finger on the card, which
    // drags it rather than zooming: say so rather than fail later as "no zoom".
    if (!point) throw new Error(`no bare canvas for a pinch near ${Math.round(atX)},${Math.round(atY)} (lands on ${await landsOn(page, atX, atY)}; camera k=${before.k})`);
    const { x, y } = at = point;
    await where([PINCH_NEAR, PINCH_FAR]);
    const [from, to] = direction === 'in' ? [PINCH_NEAR, PINCH_FAR] : [PINCH_FAR, PINCH_NEAR];
    // Only touch events from this session: turning touch emulation on in a CDP
    // session and then detaching it turns the page's pointer back to fine, and
    // the rest of the journey would run as a mouse user (#350).
    const cdp = await page.context().newCDPSession(page);
    try {
      for (let step = 0; step <= 8; step++) {
        const distance = from + (to - from) * step / 8;
        const touchPoints = [{ x: Math.round(x - distance), y: Math.round(y), id: 1 }, { x: Math.round(x + distance), y: Math.round(y), id: 2 }];
        await cdp.send('Input.dispatchTouchEvent', { type: step ? 'touchMove' : 'touchStart', touchPoints } as any);
        await page.waitForTimeout(30);
      }
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] } as any);
    } catch (error) {
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchCancel', touchPoints: [] } as any).catch(() => {});
      throw error;
    } finally {
      await cdp.detach().catch(() => {});
    }
  } else {
    const { x, y } = at = (await canvasPoint(page, atX, atY)) ?? { x: atX, y: atY };
    await where([]);
    await page.mouse.move(x, y);
    await page.mouse.wheel(0, direction === 'in' ? -240 : 240);
  }
  await page.waitForTimeout(450);
  const after = await camera(page);
  return `k ${before.k}->${after.k} page scale ${after.page} at ${Math.round(at.x)},${Math.round(at.y)} (started on ${startedOn})`;
}

/** The graph camera's zoom and the browser's own page zoom, for failure messages. */
function camera(page: Page) {
  return page.evaluate(() => {
    const k = (document.querySelector('.graph-container > svg') as any)?.__zoom?.k;
    return { k: typeof k === 'number' ? k.toFixed(3) : 'none', page: (visualViewport?.scale ?? 1).toFixed(2) };
  });
}

/** Start each path from the whole graph in view. Phones have no fit button, so
 * there the path starts from wherever creating the items left the camera. */
async function frameAll(page: Page) {
  const fit = page.getByRole('button', { name: 'Zoom to fit — frame all nodes' });
  if (!(await fit.isVisible().catch(() => false))) return;
  await fit.click();
  await page.waitForTimeout(700);
}

/** What a press at (x, y) would land on, for failure messages. */
async function landsOn(page: Page, x: number, y: number) {
  return page.evaluate(({ x, y }) => {
    const hit = document.elementFromPoint(x, y);
    if (!hit) return 'nothing (off screen)';
    // The whole graph sits inside [data-testid=workspace-content]: name what in
    // the graph was hit first, or a card would read the same as bare canvas.
    if (hit.closest('g.node')) return 'a card';
    if (hit.closest('.edge-label-group')) return 'edge label';
    const svg = document.querySelector('.graph-container > svg');
    if (svg && svg.contains(hit)) return `bare canvas (${hit.tagName.toLowerCase()})`;
    const tagged = hit.closest('[data-testid]');
    if (tagged) return `[data-testid=${tagged.getAttribute('data-testid')}]`;
    const cls = typeof hit.className === 'string' ? hit.className.trim().split(/\s+/).slice(0, 2).join('.') : '';
    return `${hit.tagName.toLowerCase()}${hit.id ? `#${hit.id}` : ''}${cls ? `.${cls}` : ''}`;
  }, { x, y });
}

/** The card's box when a press at its centre reaches the card and stays so:
 * checked twice, 350 ms apart, so something appearing over the card or a camera
 * still moving cannot come between look and tap. Otherwise, why it is not. */
async function onScreen(page: Page, item: Item): Promise<{ box: NonNullable<Awaited<ReturnType<typeof cardBox>>> } | { why: string }> {
  const first = await cardBox(page, item.id);
  if (!first) return { why: 'card not drawn' };
  if (!(await clickable(page, item.id, first.cx, first.cy))) return { why: `a press at its centre lands on ${await landsOn(page, first.cx, first.cy)}` };
  await page.waitForTimeout(350);
  const box = await cardBox(page, item.id);
  if (!box) return { why: 'card disappeared within 350 ms' };
  const moved = Math.hypot(box.cx - first.cx, box.cy - first.cy);
  if (moved >= 2) return { why: `card moved ${moved.toFixed(0)} px in 350 ms` };
  if (!(await clickable(page, item.id, box.cx, box.cy))) return { why: `covered within 350 ms by ${await landsOn(page, box.cx, box.cy)}` };
  return { box };
}

/** Drag empty canvas so (x, y) moves to the middle of the graph: a one-finger
 * swipe on touch, a mouse drag on desktop. Returns false if already in view, or
 * with `toCentre`, if already near the middle (used when something on screen,
 * such as the floating zoom buttons, covers the point). */
async function panIntoView(page: Page, x: number, y: number, toCentre = false) {
  const f = (await page.locator('.graph-container').boundingBox())!;
  const margin = 40;
  if (toCentre) {
    if (Math.hypot(x - (f.x + f.width / 2), y - (f.y + f.height / 2)) < 30) return false;
  } else if (x > f.x + margin && x < f.x + f.width - margin && y > f.y + margin && y < f.y + f.height - margin) return false;
  const sx = f.x + f.width * 0.5, sy = f.y + f.height * 0.25; // start on canvas, above where cards land
  const dx = Math.max(-f.width * 0.8, Math.min(f.width * 0.8, f.x + f.width / 2 - x));
  const dy = Math.max(-f.height * 0.6, Math.min(f.height * 0.6, f.y + f.height / 2 - y));
  if (await isTouch(page)) {
    const cdp = await page.context().newCDPSession(page);
    const touch = (type: string, px: number, py: number) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x: px, y: py }] } as any);
    await touch('touchStart', sx, sy);
    for (let i = 1; i <= 12; i++) await touch('touchMove', sx + dx * i / 12, sy + dy * i / 12);
    await touch('touchEnd', sx + dx, sy + dy);
    await cdp.detach();
  } else {
    await page.mouse.move(sx, sy); await page.mouse.down();
    await page.mouse.move(sx + dx, sy + dy, { steps: 12 }); await page.mouse.up();
  }
  await page.waitForTimeout(450);
  return true;
}

/** Hover the card (desktop); if its control (e.g. "+" or the quick-edit gear) is not
 * shown, zoom in on it a step at a time (max 6), as a person would. */
/** Why a header control is not clickable, for failure messages: the camera's
 * scale, the scale the cards were last laid out for, the card's detail, and each
 * matching control's drawn size and display. CI keeps no traces we can read, so
 * the message has to carry this. */
async function describeControl(page: Page, item: Item, control: string) {
  return page.evaluate(({ id, control }) => {
    const svg = document.querySelector('.graph-container svg') as any;
    const k = svg?.__zoom?.k;
    const g = document.querySelector('.graph-container [data-presentation-scale]');
    const card = Array.from(document.querySelectorAll('.graph-container g.node')).find((e: any) => e.__data__?.id === id);
    const controls = Array.from(document.querySelectorAll(`${control}[data-node-id="${id}"]`)).map(e => {
      const r = e.getBoundingClientRect();
      return `${Math.round(r.width)}x${Math.round(r.height)} display=${(e as HTMLElement).style.display || 'shown'}`;
    });
    const round = (v: unknown) => typeof v === 'number' ? v.toFixed(3) : String(v ?? 'none');
    return `camera k=${round(k)}, laid out for ${g?.getAttribute('data-presentation-scale') ?? 'none'}, card ${card ? card.getAttribute('data-detail') ?? 'no detail' : 'missing'}, ${controls.length} control(s)${controls.length ? ': ' + controls.join('; ') : ''}`;
  }, { id: item.id, control });
}

/** Where keyboard focus is, and what became of the item's card and its quick-edit
 * control, for failure messages (CI keeps no traces we can read). */
async function describeFocus(page: Page, item: Item) {
  return page.evaluate(id => {
    const describe = (e: Element | null) => !e ? 'nothing' : e === document.body ? 'body'
      : `${e.tagName.toLowerCase()}${e.getAttribute('class') ? '.' + e.getAttribute('class')!.split(' ').join('.') : ''}${e.getAttribute('aria-label') ? ` "${e.getAttribute('aria-label')}"` : ''}`;
    const card = Array.from(document.querySelectorAll('.graph-container g.node')).find((e: any) => e.__data__?.id === id);
    const icon = document.querySelector(`.node-edit-icon[data-node-id="${id}"]`);
    const open = document.querySelectorAll('[role="dialog"]').length;
    return `focused ${describe(document.activeElement)}; card ${card ? card.getAttribute('data-detail') ?? 'no detail' : 'missing'}${card && (card as SVGElement).style.display === 'none' ? ' (hidden)' : ''}; quick-edit control ${icon ? (icon.isConnected ? 'present' : 'detached') : 'missing'}${icon && (icon as SVGElement).style.display === 'none' ? ' (hidden)' : ''}; ${open} dialog(s) open`;
  }, item.id);
}

async function revealControl(page: Page, item: Item, control: string) {
  const touch = await isTouch(page);
  let pans = 0;
  let why = '';
  const steps: string[] = [];
  const find = () => page.evaluate(({ id, control }) => {
    for (const e of Array.from(document.querySelectorAll(`${control}[data-node-id="${id}"]`))) {
      const r = e.getBoundingClientRect();
      if (r.width < 8) continue; // hidden at this zoom (compact card)
      const x = r.x + r.width / 2, y = r.y + r.height / 2;
      return { x, y, hit: e.contains(document.elementFromPoint(x, y)) };
    }
    return null;
  }, { id: item.id, control });
  for (let step = 0; step <= 6; step++) {
    let box = await cardBox(page, item.id);
    if (!box) throw new Error(`${item.title} is not drawn`);
    for (let p = 0; p < 4 && (await panIntoView(page, box!.cx, box!.cy)); p++) { pans++; box = await cardBox(page, item.id); }
    if (!box) throw new Error(`${item.title} is not drawn`);
    if (!touch) { await page.mouse.move(box.cx, box.cy); await page.waitForTimeout(250); }
    let found = await find();
    // Shown but off screen or covered (e.g. by the floating zoom buttons): drag it
    // toward the middle, as a person would.
    for (let p = 0; found && !found.hit && p < 3 && (await panIntoView(page, found.x, found.y, true)); p++) {
      pans++;
      if (!touch) { const b2 = await cardBox(page, item.id); if (b2) await page.mouse.move(b2.cx, b2.cy); await page.waitForTimeout(250); }
      found = await find();
    }
    if (found?.hit) return { x: found.x, y: found.y, zoomIn: step, pans };
    why = found ? `a press on it lands on ${await landsOn(page, found.x, found.y)}` : `not shown at this zoom; ${await describeControl(page, item, control)}`;
    // Zoom toward the card's header, where its controls live.
    steps.push(await zoomStep(page, box.cx, box.y + Math.min(box.height * 0.25, 30), 'in'));
  }
  throw new Error(`no clickable ${control} on ${item.title}, even after zooming in 6 steps (last check: ${why}). Zoom steps: ${steps.join('; ')}`);
}

/** Bring the target into view the way a person would: zoom out over the canvas (max 6). */
async function findOnScreen(page: Page, item: Item) {
  let why = '';
  const steps: string[] = [];
  for (let step = 0; step <= 6; step++) {
    const seen = await onScreen(page, item);
    if ('box' in seen) return { box: seen.box, zoomOut: step };
    why = seen.why;
    const frame = await page.locator('.graph-container').boundingBox();
    steps.push(await zoomStep(page, frame!.x + frame!.width / 2, frame!.y + frame!.height / 2, 'out'));
  }
  throw new Error(`${item.title} could not be brought on screen to click after 6 zoom-outs (last check: ${why}). Zoom steps: ${steps.join('; ')}`);
}

export const LINK_PATHS: (LinkPath & { desktopOnly?: boolean })[] = [
  {
    id: 'plus-then-node',
    title: 'click + on an item, then click another item',
    async run(page, a, b) {
      await frameAll(page);
      const plus = await revealControl(page, a, '.node-relationship-icon');
      await press(page, plus.x, plus.y);
      await expect(page.getByTestId('grow-hint').or(page.getByText('Click empty space to grow', { exact: false })).first(), '+ must enter connect mode on the first press').toBeVisible({ timeout: 2000 });
      const target = await findOnScreen(page, b);
      await press(page, target.box.cx, target.box.cy);
      return { zoomIn: plus.zoomIn, zoomOut: target.zoomOut, pans: plus.pans };
    },
  },
  {
    id: 'inspector-connect',
    title: 'select an item, "Connect" in its panel, then click/tap another item (any zoom)',
    async run(page, a, b) {
      await frameAll(page);
      const from = await findOnScreen(page, a);
      await press(page, from.box.cx, from.box.cy);
      await page.getByRole('button', { name: `Connect ${a.title} to another item`, exact: true }).click({ timeout: 5000 });
      await expect(page.getByTestId('grow-hint').or(page.getByText('Click empty space to grow', { exact: false })).first(), 'Connect must enter connect mode').toBeVisible({ timeout: 2000 });
      const target = await findOnScreen(page, b);
      await press(page, target.box.cx, target.box.cy);
      return { zoomOut: from.zoomOut + target.zoomOut };
    },
  },
  {
    id: 'shift-click',
    desktopOnly: true,
    title: 'Shift-click an item, then Shift-click another item',
    async run(page, a, b) {
      await frameAll(page);
      const from = await findOnScreen(page, a);
      await page.keyboard.down('Shift');
      await page.mouse.click(from.box.cx, from.box.cy);
      const to = await findOnScreen(page, b);
      await page.mouse.click(to.box.cx, to.box.cy);
      await page.keyboard.up('Shift');
      return { zoomOut: from.zoomOut + to.zoomOut };
    },
  },
  {
    id: 'alt-drag',
    desktopOnly: true,
    title: 'Alt-drag from an item onto another item',
    async run(page, a, b) {
      await frameAll(page);
      const from = await findOnScreen(page, a), to = await findOnScreen(page, b);
      await page.keyboard.down('Alt');
      await page.mouse.move(from.box.cx, from.box.cy);
      await page.mouse.down();
      await page.mouse.move(to.box.cx, to.box.cy, { steps: 20 });
      await page.mouse.up();
      await page.keyboard.up('Alt');
      return {};
    },
  },
  {
    id: 'context-menu',
    expectedType: 'BLOCKS',
    title: 'open an item\'s menu (right-click, or long-press on touch), "Connect to Existing Work Items", pick the other item',
    async run(page, a, b) {
      await frameAll(page);
      const from = await findOnScreen(page, a);
      const touch = await isTouch(page);
      const dialog = page.getByRole('dialog', { name: 'Connect Work Item' });
      const openDialog = async () => {
        if (touch) await longPress(page, from.box.cx, from.box.cy);
        else await page.mouse.click(from.box.cx, from.box.cy, { button: 'right' });
        const connect = page.getByText('Connect to Existing Work Items', { exact: true });
        await expect(connect, "the item's menu must open").toBeVisible({ timeout: 5000 });
        const shortcut = page.getByText('Shift-click two items, or Alt-drag from one to another.', { exact: true });
        if (touch) await expect(shortcut).toBeHidden();
        else await expect(shortcut).toBeVisible();
        await connect.click();
      };
      await openDialog();
      if (!touch) {
        await expect(dialog.locator(':focus')).toHaveCount(1);
        const close = dialog.getByRole('button', { name: 'Close', exact: true });
        const cancel = dialog.getByRole('button', { name: 'Cancel', exact: true });
        await close.focus();
        await page.keyboard.press('Shift+Tab');
        await expect(cancel).toBeFocused();
        await page.keyboard.press('Tab');
        await expect(close).toBeFocused();
        await page.keyboard.press('Escape');
        await expect(dialog).toBeHidden();
        const sourceControl = page.getByRole('button', { name: `Quick edit ${a.title}`, exact: true })
          // A compact card is the control itself, named "<title>, <type>"; the type
          // depends on how the item was made (Default from the inline name field).
          .or(page.getByRole('button', { name: new RegExp(`^${a.title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}, \\S`) }));
        await expect(sourceControl.and(page.locator(':focus'))).toHaveCount(1).catch(async error => {
          error.message += `\nFocus after Escape: ${await describeFocus(page, a)}`;
          throw error;
        });
        await openDialog();
      }
      const search = dialog.getByPlaceholder('Search work items by title or type');
      await expect(search, '"Connect to Existing Work Items" must open the connect dialog').toBeVisible({ timeout: 5000 });
      const viewport = page.viewportSize();
      if (viewport && viewport.width < 640) {
        const { x, width } = await search.evaluate(input => input.getBoundingClientRect().toJSON());
        test.info().annotations.push({ type: 'connect-dialog-width', description: JSON.stringify({ viewport: viewport.width, search: width }) });
        expect(width, 'the work-item search fills most of the phone width').toBeGreaterThan(viewport.width * 0.75);
        expect(x, 'the search starts within the phone viewport').toBeGreaterThanOrEqual(0);
        expect(x + width, 'the search ends within the phone viewport').toBeLessThanOrEqual(viewport.width);
      }
      const relationship = dialog.getByRole('combobox', { name: 'Relationship Type', exact: true });
      if (await relationship.isVisible()) {
        await relationship.selectOption('BLOCKS');
      } else {
        await dialog.getByRole('button', { name: /^Blocks\b/ }).click();
      }
      await search.fill(b.title);
      const target = dialog.getByRole('button').filter({ has: page.getByText(b.title, { exact: true }) });
      if (viewport && viewport.width < 640) {
        const { x, width } = await target.evaluate(button => button.getBoundingClientRect().toJSON());
        expect(width, 'the selectable work item fills most of the phone width').toBeGreaterThan(viewport.width * 0.75);
        expect(x, 'the work item starts within the phone viewport').toBeGreaterThanOrEqual(0);
        expect(x + width, 'the work item ends within the phone viewport').toBeLessThanOrEqual(viewport.width);
        await target.scrollIntoViewIfNeeded();
        await test.info().attach('phone-connect-dialog', { body: await page.screenshot(), contentType: 'image/png' });
      }
      await target.click();
      await dialog.getByRole('button', { name: /^Connect 1 Node$/ }).click();
      return { zoomOut: from.zoomOut };
    },
  },
  {
    id: 'details-connect',
    title: 'quick edit an item, "Details & connections", Connect, pick the other item',
    async run(page, a, b) {
      await frameAll(page);
      const gear = await revealControl(page, a, '.node-edit-icon');
      await press(page, gear.x, gear.y);
      await page.getByTestId('node-quick-edit').getByRole('button', { name: 'Details & connections', exact: true }).click();
      const editor = page.getByRole('dialog', { name: 'Work item details', exact: true });
      await editor.getByRole('button', { name: /^Connect to other work items/ }).click();
      await editor.getByRole('checkbox', { name: `Select ${b.title} to connect`, exact: true }).locator('xpath=..').click();
      await editor.getByRole('button', { name: 'Connect Selected (1)', exact: true }).click();
      return { zoomIn: gear.zoomIn, pans: gear.pans };
    },
  },
];
