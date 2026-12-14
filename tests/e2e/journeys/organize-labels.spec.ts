import { test as base, expect, Page, TestInfo } from '@playwright/test';
import { writeFile } from 'node:fs/promises';
import { login, TEST_USERS } from '../../lib/auth';
import { gql } from '../../lib/graphRequest';
import { TEST_GRAPH_PREFIX } from '../../lib/dbHealing';
import { deleteGraphDeep, waitForStarterGraph } from '../../lib/seedGraph';
import { openGraphView } from '../../lib/journeys/workspace';
import { auditEdgeLabels, labelProblems, layoutSpread, problemCount, type LabelProblems } from '../../lib/edgeLabelAudit';
import { LAUNCH_CHECKLIST_SHAPE, PLAN_A_LAUNCH_SHAPE, WELCOME_SHAPE, type LabelShape } from '../../../packages/web/src/lib/labelClearanceShapes';
import { CARD_TITLES_HIDE_BELOW } from '../../../packages/web/src/lib/cardTitleZoom';
import { ORGANIZED_ZOOM_FLOOR } from '../../../packages/web/src/lib/labelClearance';

/**
 * JOURNEY organize-labels: after "Organize around connections", at the camera
 * the app itself rests on, every relationship label a person can see must be
 * there and readable: painted text of at least 11 px or a named 24 px icon
 * chip on a narrow touch canvas. Both must stay clear of cards and other labels, be reachable at their
 * centre and inside the visible gap of its own edge. Every edge whose two
 * cards are on screen, clear of the graph controls, must show its label. No
 * card title on screen is split inside a word (a word too wide ends in "…";
 * a path, URL or identifier may break inside).
 *
 * On a desktop or tablet a graph of up to 60 items is framed whole down to the
 * smallest zoom where card titles and labels still show (CARD_TITLES_HIDE_BELOW).
 * A phone keeps the organized floor, where a narrow card's title still fits
 * whole. When the camera rests above the floor every card must be on screen.
 * When the whole graph needs a smaller zoom, the camera holds the floor on the
 * organized hub's neighbourhood and the check covers the edges on screen (at
 * least one). The hierarchical layout is dev's and has no label room yet (#283).
 *
 * The graphs are Welcome (what a new user gets first) and a twelve-item launch
 * checklist with fifteen relationships of mixed types, the graph a person
 * imported when labels went missing. Each one is created for the test and
 * deleted after it. Organize is pressed with the real control (on a phone, in
 * the View sheet). "As loaded" is the graph's saved arrangement,
 * which no layout moves: it is recorded for comparison, not checked.
 *
 * A graph whose items all arrive unplaced (an import, an agent) opens
 * organized as it always has, and never below the zoom where titles and
 * labels show.
 */

const LABEL_MIN_ZOOM = CARD_TITLES_HIDE_BELOW;
/** Compact label chips, hub placement and wires through cards. */
const FOLLOW_UP = '#283';
const SMALL_GRAPH_ZOOM_FLOOR = CARD_TITLES_HIDE_BELOW;

type Owned = { create: (shape: LabelShape, mode: 'placed' | 'unplaced') => Promise<string> };
const test = base.extend<{ owned: Owned }>({
  owned: [async ({ page }, use) => {
    const ids: string[] = [];
    await use({
      async create(shape, mode) {
        const me = (await gql(page, '{ me { id } }')).me.id;
        const created = await gql(page, 'mutation($input:[GraphCreateInput!]!){createGraphs(input:$input){graphs{id}}}', {
          input: [{ name: `${TEST_GRAPH_PREFIX} Labels ${shape.name} ${Date.now()}`, type: 'PROJECT', status: 'ACTIVE', createdBy: me, isShared: true }],
        });
        const graphId = created.createGraphs.graphs[0].id as string;
        ids.push(graphId);
        // "unplaced": no item has a saved position, as when an import or an
        // agent makes them, so the graph is organized when it opens.
        const items = await gql(page, 'mutation($input:[WorkItemCreateInput!]!){createWorkItems(input:$input){workItems{id title}}}', {
          input: shape.items.map(item => ({
            type: item.type, title: item.title, status: item.status, priority: 0.5,
            description: item.description ?? null,
            positionX: mode === 'placed' ? item.x ?? 0 : 0,
            positionY: mode === 'placed' ? item.y ?? 0 : 0,
            positionZ: 0,
            owner: { connect: { where: { node: { id: me } } } },
            graph: { connect: { where: { node: { id: graphId } } } },
          })),
        });
        const idOf = new Map<string, string>();
        shape.items.forEach((item, i) => idOf.set(item.key, items.createWorkItems.workItems[i].id));
        if (shape.edges.length) {
          await gql(page, 'mutation($input:[EdgeCreateInput!]!){createEdges(input:$input){edges{id}}}', {
            input: shape.edges.map(edge => ({
              type: edge.type, weight: 1,
              source: { connect: { where: { node: { id: idOf.get(edge.source) } } } },
              target: { connect: { where: { node: { id: idOf.get(edge.target) } } } },
            })),
          });
        }
        return graphId;
      },
    });
    for (const id of ids) await deleteGraphDeep(page, id, { strict: true });
  }, { timeout: 60_000 }],
});

const touch = (page: Page) => page.evaluate(() => matchMedia('(pointer: coarse)').matches);
async function press(page: Page, locator: ReturnType<Page['getByRole']>) {
  await expect(locator).toBeEnabled();
  if (await touch(page)) await locator.tap(); else await locator.click();
}

async function evidence(info: TestInfo, name: string, body: string | Buffer, contentType: string) {
  const path = info.outputPath(name);
  await writeFile(path, body);
  await info.attach(name, { path, contentType });
}

type Metrics = { atRest: boolean; cameraReady: boolean; nodeCount: number };
const metrics = (page: Page) => page.evaluate(() => (window as unknown as { __layoutMetrics?: () => Metrics | null }).__layoutMetrics?.() ?? null);

/** Wait for the layout and camera to rest, then for labels to be placed again. */
async function settled(page: Page, cards: number) {
  await expect.poll(async () => {
    const m = await metrics(page);
    return !!m && m.atRest && m.cameraReady && m.nodeCount === cards;
  }, { timeout: 30_000 }).toBe(true);
  await page.waitForTimeout(900);
  await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
}

async function openGraph(page: Page, graphId: string, cards: number) {
  await page.evaluate(id => {
    localStorage.setItem('currentGraphId', id);
    localStorage.setItem('graphdone:viewMode', 'graph');
    localStorage.setItem('graphdone:layoutMode', 'force');
  }, graphId);
  await page.goto('/');
  await openGraphView(page);
  await expect(page.locator('.graph-container .node')).toHaveCount(cards, { timeout: 20_000 });
  await settled(page, cards);
}

async function organize(page: Page) {
  if (await page.getByRole('button', { name: 'View options', exact: true }).isVisible()) {
    await press(page, page.getByRole('button', { name: 'View options', exact: true }));
  }
  await press(page, page.getByRole('button', { name: /^Organize around connections/ }).first());
}

type Stage = { graph: string; stage: string; checked: boolean; edges: number; scale: number; cards: number; offScreen: number; underControlsCards: number; drawn: number; inView: number; underControls: number; shown: number; problems: LabelProblems; count: number; wiresThroughCards: string[]; spread: Awaited<ReturnType<typeof layoutSpread>>; brokenTitles: string[] };

async function measure(page: Page, shape: LabelShape, stage: string, checked = true): Promise<Stage> {
  // The "Layout saved" note lasts a few seconds over the bottom of the graph;
  // measure the view a person is left with.
  if (checked) await expect(page.getByTestId('layout-save-status')).toHaveCount(0, { timeout: 15_000 });
  const audit = await auditEdgeLabels(page);
  const problems = labelProblems(audit);
  return {
    graph: shape.name, stage, checked, edges: shape.edges.length, scale: Math.round(audit.scale * 1000) / 1000, cards: audit.cards, offScreen: audit.offScreenCards, underControlsCards: audit.cardsUnderControls,
    drawn: audit.drawnEdges, inView: audit.inViewEdges, underControls: audit.underControls, shown: audit.shownLabels,
    problems, count: problemCount(problems), wiresThroughCards: audit.wiresThroughCards, spread: await layoutSpread(page), brokenTitles: await brokenTitles(page),
  };
}

/**
 * Card title lines on screen that split a word: every line must be whole words
 * of the title, and only a line ending in "…" may end in the start of a word.
 * A path, URL or identifier (graphSymbolLayout's tokens) may break anywhere.
 */
function brokenTitles(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const out: string[] = [];
    for (const group of document.querySelectorAll<SVGGElement>('.graph-container .node .node-title-group')) {
      const box = group.getBoundingClientRect();
      if (box.right <= 0 || box.bottom <= 0 || box.left >= innerWidth || box.top >= innerHeight) continue;
      const title = group.querySelector('title')?.textContent ?? '';
      const words = title.replace(/\s+/g, ' ').trim().split(' ');
      const token = (word: string) => /[^\p{L}'’]|\p{Ll}\p{Lu}/u.test(word.replace(/^\p{P}+|\p{P}+$/gu, ''));
      for (const text of group.querySelectorAll<SVGTextElement>('.node-title-text')) {
        if (getComputedStyle(text).opacity === '0') continue;
        const line = text.textContent ?? '';
        const clipped = line.endsWith('…');
        const tokens = (clipped ? line.slice(0, -1) : line).split(' ').filter(Boolean);
        const whole = tokens.every((part, index) => words.includes(part)
          || (clipped && index === tokens.length - 1 && words.some(word => word.startsWith(part)))
          || words.some(word => token(word) && word.includes(part)));
        if (!whole && line !== 'Untitled') out.push(`"${line}" in "${title}"`);
      }
    }
    return out;
  });
}

const summary = (stages: Stage[]) => stages.map(s =>
  `${s.graph} / ${s.stage}${s.checked ? '' : ' [not checked]'}: zoom ${s.scale}, ${s.cards - s.offScreen}/${s.cards} cards on screen (${s.underControlsCards} partly under controls), ${s.shown}/${s.drawn} labels shown, ${s.inView} edges in view (${s.underControls} under controls) — hidden ${s.problems.hidden.length}, under a card ${s.problems.covered.length}, on another label ${s.problems.overlapping.length}, centre not reachable ${s.problems.unreachable.length}, outside the gap ${s.problems.outOfGap.length}, text too small or hidden ${s.problems.small.length}, invalid chips ${s.problems.invalidChips.length}, wires through cards ${s.wiresThroughCards.length} (recorded), titles split mid-word ${s.brokenTitles.length}`
).join('\n');

const slug = (name: string) => name.toLowerCase().replace(/[^a-z0-9]+/g, '-');

async function organizeAndCheck(page: Page, owned: Owned, info: TestInfo, shape: LabelShape) {
  const stages: Stage[] = [];
  const graphId = await owned.create(shape, 'placed');
  await openGraph(page, graphId, shape.items.length);
  stages.push(await measure(page, shape, 'as loaded', false));
  await evidence(info, `${slug(shape.name)}-before.png`, await page.screenshot(), 'image/png');
  await organize(page);
  await settled(page, shape.items.length);
  stages.push(await measure(page, shape, 'organized'));
  await evidence(info, `${slug(shape.name)}-organized.png`, await page.screenshot(), 'image/png');
  return stages;
}

/** Why a checked stage fails; empty when every label there reads. */
function failures(s: Stage, edgesInView: boolean, floor: number): string[] {
  const out: string[] = [];
  if (s.count > 0) out.push(`${s.count} label problems\n  ${Object.entries(s.problems).filter(([, list]) => list.length).map(([kind, list]) => `${kind}: ${list.slice(0, 6).join('; ')}`).join('\n  ')}`);
  if (s.scale < LABEL_MIN_ZOOM) out.push(`rests at zoom ${s.scale}, below the ${LABEL_MIN_ZOOM} where labels show`);
  if (s.drawn !== s.edges) out.push(`${s.drawn} of ${s.edges} relationships drawn`);
  if (s.brokenTitles.length) out.push(`card titles split mid-word: ${s.brokenTitles.join('; ')}`);
  if (edgesInView && s.inView === 0) out.push('no edge has both cards on screen');
  if (s.scale > floor + 0.005 && s.offScreen > 0) out.push(`${s.offScreen} cards off screen although the camera could zoom out further`);
  return out;
}

/** The zoom the camera may rest at after Organize when the whole graph needs less. */
const floorFor = (project: string) => (project === 'journeys-iphone' ? ORGANIZED_ZOOM_FLOOR : SMALL_GRAPH_ZOOM_FLOOR);

async function report(info: TestInfo, stages: Stage[], edgesInView = true) {
  await evidence(info, 'label-stages.json', JSON.stringify(stages, null, 2), 'application/json');
  await evidence(info, 'label-summary.txt', summary(stages), 'text/plain');
  const failing = stages.filter(s => s.checked).flatMap(s => failures(s, edgesInView, floorFor(info.project.name)).map(reason => `${s.graph} / ${s.stage}: ${reason}`));
  expect(failing, `labels are not all readable:\n${summary(stages)}`).toEqual([]);
}

test.describe.configure({ timeout: 150_000 });

test.beforeEach(async ({ page }) => {
  await login(page, TEST_USERS.ADMIN);
  await waitForStarterGraph(page);
});

for (const shape of [WELCOME_SHAPE, LAUNCH_CHECKLIST_SHAPE])
  test(`JOURNEY organize-labels: ${shape.name} keeps every relationship label readable after Organize`, async ({ page, owned }, info) => {
    const crowdedPhone = info.project.name === 'journeys-iphone' && shape === LAUNCH_CHECKLIST_SHAPE;
    if (crowdedPhone) info.annotations.push({ type: 'limit', description: `the whole Launch checklist still does not fit above the title-readability floor (${FOLLOW_UP})` });
    await report(info, await organizeAndCheck(page, owned, info, shape), !crowdedPhone);
    if (crowdedPhone) {
      const audit = await auditEdgeLabels(page);
      expect(audit.scale).toBeCloseTo(ORGANIZED_ZOOM_FLOOR, 2);
      const label = audit.labels.find(label => label.shown && label.hit && label.inView && label.chip)
        ?? audit.labels.find(label => label.shown && label.hit && label.chip);
      expect(label).toBeDefined();
      const name = `Edit connection: ${label!.sourceTitle} ${label!.text.toLowerCase()} ${label!.targetTitle}`;
      const button = page.getByRole('button', { name, exact: true });
      const dialog = page.getByRole('dialog', { name: 'Edit relationship' });
      const fullLabel = `Editing relationship: ${label!.sourceTitle} → ${label!.targetTitle}`;
      const type = dialog.getByRole('button', { name: label!.text, exact: true });
      const close = dialog.getByRole('button', { name: 'Close relationship editor' });
      await button.tap();
      await expect(dialog).toContainText(fullLabel);
      await expect(type).toHaveAttribute('aria-pressed', 'true');
      await evidence(info, 'chip-opened-full-label.png', await page.screenshot(), 'image/png');
      await close.tap();
      await expect(dialog).toHaveCount(0);
      await button.focus();
      await page.keyboard.press('Enter');
      await expect(dialog).toContainText(fullLabel);
      await expect(type).toHaveAttribute('aria-pressed', 'true');
      await close.tap();
      await evidence(info, 'chip-interaction.json', JSON.stringify({ scale: audit.scale, ...label!.chip, name, fullLabel, tap: true, keyboard: true }, null, 2), 'application/json');
    }
    if (shape === LAUNCH_CHECKLIST_SHAPE && info.project.name === 'journeys') {
      const audit = await auditEdgeLabels(page);
      const full = audit.labels.find(label => label.shown && label.textPx >= 11);
      expect(full).toBeDefined();
      const text = page.locator(`[data-edge-id="${full!.id}"] .edge-label`);
      await text.evaluate(element => element.style.display = 'none');
      try {
        const hidden = await auditEdgeLabels(page);
        expect(hidden.labels.find(label => label.id === full!.id)?.textPx).toBe(0);
        expect(labelProblems(hidden).small).toContain(`${full!.text} (${full!.sourceTitle} → ${full!.targetTitle})`);
      } finally {
        await text.evaluate(element => element.style.removeProperty('display'));
      }
    }
  });

test('JOURNEY organize-labels: a graph of unplaced items opens no smaller than its titles and labels show', async ({ page, owned }, info) => {
  const shape = PLAN_A_LAUNCH_SHAPE;
  await openGraph(page, await owned.create(shape, 'unplaced'), shape.items.length);
  const opened = await measure(page, shape, 'opened unplaced', false);
  await evidence(info, `${slug(shape.name)}-opened-unplaced.png`, await page.screenshot(), 'image/png');
  await evidence(info, 'label-summary.txt', summary([opened]), 'text/plain');
  expect(opened.scale, summary([opened])).toBeGreaterThanOrEqual(LABEL_MIN_ZOOM);
});
