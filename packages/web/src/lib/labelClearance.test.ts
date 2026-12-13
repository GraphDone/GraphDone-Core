import { describe, expect, it } from 'vitest';
import {
  edgeLabelDimensions,
  EDGE_LABEL_SIZE,
  graphItemLayout,
  type TextMeasure,
} from './graphSymbolLayout';
import { getRelationshipConfig } from '../constants/workItemConstants';
import type { RelationshipType } from '../types/graph';
import {
  projectRelationshipPriority,
  relationshipPriorityTier,
} from './relationshipPriority';
import {
  clearFreeCards,
  clearWiresOffCards,
  labelGap,
  labelReport,
  wiresThroughCards,
  framedZoom,
  LABEL_MIN_ZOOM,
  SMALL_GRAPH_ZOOM_FLOOR,
  WHOLE_FIT_MAX_CARDS,
  ORGANIZED_ZOOM_FLOOR,
  organizeWithLabelRoom,
  placeGraphLabels,
  spreadForLabels,
  SPREAD_SLACK,
  WIRE_CLEAR_CHECKS,
  type LabelCard,
  type LabelEdge,
} from './labelClearance';
import { organizeTopology } from './topologyOrganization';
import { LABEL_SHAPES, type LabelShape } from './labelClearanceShapes';

// measureGraphText's own estimate when there is no canvas: wider than the
// browser's text, so layouts that pass here have room to spare on screen.
const measure: TextMeasure = (text, size) => Array.from(text).length * size * 0.65;

// Graph-area sizes of the three screens the browser journey uses.
const SCREENS = {
  desktop: { width: 1376, height: 750 },
  iPad: { width: 834, height: 1000 },
  iPhone: { width: 390, height: 560 },
} as const;

type Item = { id: string; title: string; type: string; description?: string; x: number; y: number };
type Edge = { id: string; source: string; target: string; type: string };
type Points = ReadonlyMap<string, { x: number; y: number }>;

/** A shape as the renderer draws it: one relationship per pair, "+N" for the rest. */
function graph(shape: LabelShape) {
  const items: Item[] = shape.items.map(item => ({
    id: item.key, title: item.title, type: item.type, description: item.description, x: item.x ?? 0, y: item.y ?? 0,
  }));
  const edges: Edge[] = shape.edges.map((edge, i) => ({ id: `e${i}`, ...edge }));
  const priority = projectRelationshipPriority(items, edges, 'essential');
  const labels = new Map<string, ReturnType<typeof edgeLabelDimensions>>();
  for (const edge of edges) {
    if (!priority.representedIds.has(edge.id)) continue;
    const pair = priority.byEdge.get(edge.id);
    const more = pair && pair.primary.id === edge.id ? pair.summarized.length : 0;
    const text = `${getRelationshipConfig(edge.type as RelationshipType).label}${more ? ` +${more}` : ''}`;
    labels.set(edge.id, edgeLabelDimensions(measure(text, EDGE_LABEL_SIZE)));
  }
  const drawn: LabelEdge[] = edges.filter(edge => labels.has(edge.id)).map(edge => ({
    id: edge.id, source: edge.source, target: edge.target, label: labels.get(edge.id)!, priority: relationshipPriorityTier(edge.type),
  }));
  return {
    items, edges, drawn,
    dimensionsAt: (item: Item, scale: number) => graphItemLayout(item, measure, scale),
    labelFor: (edge: Edge) => labels.get(edge.id) ?? null,
    priority: (edge: Edge) => relationshipPriorityTier(edge.type),
  };
}
type Graph = ReturnType<typeof graph>;

const cardsAt = (g: Graph, positions: Points, zoom: number): LabelCard[] =>
  g.items.map(item => ({ id: item.id, ...positions.get(item.id)!, ...g.dimensionsAt(item, zoom) }));

/** Every way a label can be unreadable, at `zoom`; all empty when they all read. */
function problems(g: Graph, positions: Points, zoom: number) {
  const cards = cardsAt(g, positions, zoom);
  return labelReport(cards, g.drawn, placeGraphLabels(cards, g.drawn, { zoom }));
}
const NONE = { hidden: [], onCards: [], onLabels: [], outOfGap: [] };

/** Pairs of cards that overlap at 100%. */
function cardsTouching(g: Graph, positions: Points) {
  const cards = cardsAt(g, positions, 1);
  const touching: string[] = [];
  for (const [i, a] of cards.entries())
    for (const b of cards.slice(i + 1))
      if (Math.abs(a.x - b.x) * 2 < a.width + b.width && Math.abs(a.y - b.y) * 2 < a.height + b.height) touching.push(`${a.id} × ${b.id}`);
  return touching;
}

/** Area of the box around every card at 100%. */
function area(g: Graph, positions: Points) {
  const cards = cardsAt(g, positions, 1);
  const left = Math.min(...cards.map(card => card.x - card.width / 2)), right = Math.max(...cards.map(card => card.x + card.width / 2));
  const top = Math.min(...cards.map(card => card.y - card.height / 2)), bottom = Math.max(...cards.map(card => card.y + card.height / 2));
  return (right - left) * (bottom - top);
}

// The organizer without label room (as it was), for how much room labels cost.
const plain = (g: Graph, screen: Screen) => organizeTopology(g.items, g.edges, item => g.dimensionsAt(item, 1), SCREENS[screen]);

type Screen = keyof typeof SCREENS;
const cases = LABEL_SHAPES.filter(shape => shape.edges.length)
  .flatMap(shape => (Object.keys(SCREENS) as Screen[]).map(screen => [shape.name, screen, shape] as const));

describe('labelGap', () => {
  it('asks for the label, its clearance and the arrowhead, growing below 100% zoom', () => {
    expect(labelGap({ width: 120, height: 30 }, 1)).toBe(120 + 32 + 16);
    expect(labelGap({ width: 120, height: 30 }, 1.25)).toBe(168);
    expect(labelGap({ width: 120, height: 30 }, 0.5)).toBe(240 + 48);
  });
});

describe('placeGraphLabels', () => {
  it('hides the label of an edge too short for it, and shows it once the cards part', () => {
    const g = graph({ name: 'pair', items: [
      { key: 'a', title: 'Write the plan', type: 'TASK', status: 'NOT_STARTED' },
      { key: 'b', title: 'Review the plan', type: 'TASK', status: 'NOT_STARTED' },
    ], edges: [{ source: 'a', target: 'b', type: 'DEPENDS_ON' }] });
    const [a, b] = g.items.map(item => g.dimensionsAt(item, 1).width);
    const at = (gap: number) => new Map([['a', { x: 0, y: 0 }], ['b', { x: (a + b) / 2 + gap, y: 0 }]]);
    expect(problems(g, at(64), 1).hidden).toEqual(['e0']);
    expect(problems(g, at(labelGap(g.drawn[0].label, 1) + 1), 1)).toEqual(NONE);
    // At 65% the same label is half as big again in graph units.
    expect(problems(g, at(labelGap(g.drawn[0].label, 1) + 1), ORGANIZED_ZOOM_FLOOR).hidden).toEqual(['e0']);
  });
});

describe('organizeWithLabelRoom', () => {
  it.each(cases)('%s on %s: every label reads at the zoom it is framed at and at 100%%', (_name, screen, shape) => {
    const g = graph(shape);
    const result = organizeWithLabelRoom(g.items, g.edges, { ...g, viewport: SCREENS[screen] });
    expect(result.zoom).toBeGreaterThanOrEqual(ORGANIZED_ZOOM_FLOOR);
    expect(problems(g, result.positions, result.zoom)).toEqual(NONE);
    expect(problems(g, result.positions, 1)).toEqual(NONE);
    expect(cardsTouching(g, result.positions)).toEqual([]);
  });

  it.each(cases)('%s on %s: takes at most 2.8 times the area of the organizer without label room', (_name, screen, shape) => {
    const g = graph(shape);
    const result = organizeWithLabelRoom(g.items, g.edges, { ...g, viewport: SCREENS[screen] });
    expect(area(g, result.positions) / area(g, plain(g, screen).positions)).toBeLessThan(2.8);
  });

  it('changes nothing where the organizer already left room for every label', () => {
    const g = graph(LABEL_SHAPES.find(shape => shape.name === 'Hub with 12 spokes')!);
    const before = plain(g, 'desktop');
    expect(problems(g, before.positions, ORGANIZED_ZOOM_FLOOR)).toEqual(NONE);
    const result = organizeWithLabelRoom(g.items, g.edges, { ...g, viewport: SCREENS.desktop });
    expect(result.positions).toEqual(before.positions);
  });
});

// What the app does for a graph of at most WHOLE_FIT_MAX_CARDS: framed whole
// down to SMALL_GRAPH_ZOOM_FLOOR, every label drawn at the zoom it is framed at.
const SMALL = LABEL_SHAPES.filter(shape => shape.items.length <= WHOLE_FIT_MAX_CARDS && ['Welcome', 'Launch checklist'].includes(shape.name));
const smallCases = SMALL.flatMap(shape => (Object.keys(SCREENS) as Screen[]).map(screen => [shape.name, screen, shape] as const));

describe('the whole small graph on screen', () => {
  it.each(smallCases)('%s on %s: organized, framed at a zoom that draws every label', (_name, screen, shape) => {
    const g = graph(shape);
    const result = organizeWithLabelRoom(g.items, g.edges, { ...g, viewport: SCREENS[screen], floor: SMALL_GRAPH_ZOOM_FLOOR });
    expect(result.zoom).toBeGreaterThanOrEqual(LABEL_MIN_ZOOM);
    expect(problems(g, result.positions, result.zoom)).toEqual(NONE);
    expect(cardsTouching(g, result.positions)).toEqual([]);
  });

  it('the Welcome graph is framed whole on desktop and iPad', () => {
    const g = graph(LABEL_SHAPES.find(shape => shape.name === 'Welcome')!);
    for (const screen of ['desktop', 'iPad'] as const) {
      const options = { ...g, viewport: SCREENS[screen], floor: SMALL_GRAPH_ZOOM_FLOOR };
      const result = organizeWithLabelRoom(g.items, g.edges, options);
      expect(framedZoom(g.items, result.positions, options, 0)).toBeGreaterThanOrEqual(SMALL_GRAPH_ZOOM_FLOOR);
    }
  });

  it('turns a tall organized layout to a wide screen (Launch checklist on desktop)', () => {
    const g = graph(LABEL_SHAPES.find(shape => shape.name === 'Launch checklist')!);
    const options = { ...g, viewport: SCREENS.desktop, floor: SMALL_GRAPH_ZOOM_FLOOR };
    const xs = [...organizeWithLabelRoom(g.items, g.edges, options).positions.values()].map(p => p.x);
    const ys = [...organizeWithLabelRoom(g.items, g.edges, options).positions.values()].map(p => p.y);
    expect(Math.max(...xs) - Math.min(...xs)).toBeGreaterThan(Math.max(...ys) - Math.min(...ys));
  });
});

/** A generated graph: `n` tasks, `m` relationships mostly between near neighbours. */
function generated(n: number, m: number, seed = 7): LabelShape {
  let state = seed;
  const random = () => (state = (state * 16807) % 2147483647) / 2147483647;
  const types = ['DEPENDS_ON', 'BLOCKS', 'RELATES_TO', 'ENABLES'];
  const edges: LabelShape['edges'] = [];
  const seen = new Set<string>();
  while (edges.length < m) {
    const a = Math.floor(random() * n),
      b = Math.min(n - 1, Math.max(0, a + Math.floor((random() - 0.5) * 12)));
    const key = `${Math.min(a, b)}-${Math.max(a, b)}`;
    if (a === b || seen.has(key)) continue;
    seen.add(key);
    edges.push({ source: `t${a}`, target: `t${b}`, type: types[edges.length % types.length] });
  }
  return {
    name: `Generated ${n}`,
    items: Array.from({ length: n }, (_, i) => ({ key: `t${i}`, title: `Task ${i + 1} of the plan`, type: 'TASK', status: 'NOT_STARTED' })),
    edges,
  };
}

describe('bounded work', () => {
  it('a hub with four spokes on a phone is framed at the closest zoom that shows every label, not at the lowest', () => {
    const shape: LabelShape = {
      name: 'Hub',
      items: ['System coordinator', 'Subsystem 1', 'Subsystem 2', 'Subsystem 3', 'Subsystem 4'].map((title, i) => ({ key: `h${i}`, title, type: 'TASK', status: 'NOT_STARTED' })),
      edges: [1, 2, 3, 4].map(i => ({ source: 'h0', target: `h${i}`, type: 'BLOCKS' })),
    };
    const g = graph(shape);
    const result = organizeWithLabelRoom(g.items, g.edges, { ...g, viewport: SCREENS.iPhone, floor: SMALL_GRAPH_ZOOM_FLOOR });
    // The widest layout (room for labels at the lowest zoom) also fits; the
    // search must go on to the closest zoom instead of settling for it.
    expect(result.labelZoom).toBeGreaterThan(LABEL_MIN_ZOOM + 0.03);
    expect(result.zoom).toBeGreaterThanOrEqual(result.labelZoom);
    expect(problems(g, result.positions, result.zoom)).toEqual(NONE);
  });

  // Organize runs in the click handler: a whole layout of WHOLE_FIT_MAX_CARDS
  // cards takes about 100 ms on a desktop. The bound has room for a slow test
  // runner, not for the seconds it once took.
  it('Organize of 60 cards and 90 relationships finishes within a second', () => {
    const g = graph(generated(WHOLE_FIT_MAX_CARDS, 90));
    const options = { ...g, viewport: SCREENS.desktop, floor: SMALL_GRAPH_ZOOM_FLOOR };
    const run = () => organizeWithLabelRoom(g.items, g.edges, options);
    run();
    const start = performance.now();
    run();
    expect(performance.now() - start).toBeLessThan(1000);
  });

  it.each([SMALL_GRAPH_ZOOM_FLOOR, ORGANIZED_ZOOM_FLOOR])('above WHOLE_FIT_MAX_CARDS (floor %s) Organize is the plain organizer', floor => {
    const g = graph(generated(WHOLE_FIT_MAX_CARDS + 1, 90));
    const options = { ...g, viewport: SCREENS.desktop, floor };
    const dims = (item: (typeof g.items)[number]) => g.dimensionsAt(item, 1);
    expect(organizeWithLabelRoom(g.items, g.edges, options).positions).toEqual(organizeTopology(g.items, g.edges, dims, SCREENS.desktop).positions);
  });
});

describe('spreadForLabels', () => {
  it('returns 1 when every label already shows, and the smallest factor that frees them otherwise', () => {
    const g = graph(LABEL_SHAPES.find(shape => shape.name === 'Long chain')!);
    const sizes = new Map(g.items.map(item => [item.id, g.dimensionsAt(item, 1)]));
    const row = (gap: number) => {
      let x = 0;
      return new Map(g.items.map(item => {
        const at = { x: x + sizes.get(item.id)!.width / 2, y: 0 };
        x += sizes.get(item.id)!.width + gap;
        return [item.id, at];
      }));
    };
    const anchor = { x: 0, y: 0 };
    expect(spreadForLabels(row(400), sizes, g.drawn, { zoom: 1, anchor })).toBe(1);
    const factor = spreadForLabels(row(40), sizes, g.drawn, { zoom: 1, anchor });
    expect(factor).toBeGreaterThan(1);
    expect(factor).toBeLessThan(4);
    const spread = new Map([...row(40)].map(([id, p]) => [id, { x: p.x * factor, y: 0 }]));
    expect(problems(g, spread, 1).hidden).toEqual([]);
    // Just under the smallest factor (the result has 10% to spare) is not enough.
    const less = new Map([...row(40)].map(([id, p]) => [id, { x: p.x * (factor / SPREAD_SLACK - 0.05), y: 0 }]));
    expect(problems(g, less, 1).hidden.length).toBeGreaterThan(0);
  });
});

describe('clearFreeCards', () => {
  // A settled force layout that left cards too close: a tight grid.
  const cramped = (g: Graph, zoom: number) => {
    const columns = Math.ceil(Math.sqrt(g.items.length));
    return g.items.map((item, i) => ({
      id: item.id,
      x: (i % columns) * 300,
      y: Math.floor(i / columns) * 160,
      ...g.dimensionsAt(item, zoom),
    }));
  };

  it.each(LABEL_SHAPES.filter(shape => shape.edges.length).map(shape => [shape.name, shape] as const))(
    '%s: frees every label by moving only free cards', (_name, shape) => {
      const g = graph(shape);
      const zoom = LABEL_MIN_ZOOM;
      const cards = cramped(g, zoom);
      const pinned = cards[0].id;
      const { moved, hidden } = clearFreeCards(cards, g.drawn, { zoom, free: id => id !== pinned });
      expect(hidden).toEqual([]);
      expect(moved.has(pinned)).toBe(false);
      const positions = new Map(cards.map(card => [card.id, moved.get(card.id) ?? { x: card.x, y: card.y }]));
      expect(problems(g, positions, zoom)).toEqual(NONE);
    });

  it('moves nothing when every label already shows, and never moves a pinned card', () => {
    const g = graph(LABEL_SHAPES.find(shape => shape.name === 'Welcome')!);
    const result = organizeWithLabelRoom(g.items, g.edges, { ...g, viewport: SCREENS.desktop });
    const cards = cardsAt(g, result.positions, 1);
    expect(clearFreeCards(cards, g.drawn, { zoom: 1, free: () => true }).moved.size).toBe(0);
    const tight = cards.map((card, i) => ({ ...card, x: i * (card.width + 30), y: 0 }));
    const stuck = clearFreeCards(tight, g.drawn, { zoom: 1, free: () => false });
    expect(stuck.moved.size).toBe(0);
    expect(stuck.hidden.length).toBeGreaterThan(0);
  });

  // One card an agent or the API added to a saved graph has no saved position,
  // so it is the only free card when the layout settles. Two saved cards sit
  // so close that their own label is hidden: only a person can fix that, and
  // it must not throw the new card away (as the settled layout does it twice).
  describe('one new card in a saved graph whose saved cards hide a label', () => {
    const g = graph({
      name: 'Saved graph and one new card',
      items: [['a', 'Draft the plan'], ['b', 'Review the plan'], ['c', 'Ship the release'], ['n', 'Added by an agent']]
        .map(([key, title]) => ({ key, title, type: 'TASK', status: 'NOT_STARTED' })),
      edges: [{ source: 'a', target: 'b', type: 'BLOCKS' }, { source: 'c', target: 'n', type: 'BLOCKS' }],
    });
    const zoom = 0.5;
    const free = (id: string) => id === 'n';
    const settle = (start: Record<string, { x: number; y: number }>) => {
      const after: Points[] = [];
      let positions: Points = new Map(Object.entries(start));
      for (let pass = 0; pass < 3; pass++) {
        const { moved } = clearFreeCards(cardsAt(g, positions, zoom), g.drawn, { zoom, free });
        positions = new Map([...positions].map(([id, p]) => [id, moved.get(id) ?? p]));
        after.push(positions);
      }
      return after;
    };
    const ab = g.drawn.find(edge => edge.source === 'a')!.id, cn = g.drawn.find(edge => edge.source === 'c')!.id;
    // The new card's visible gap to the saved card it is linked to.
    const gapToC = (positions: Points) => {
      const [c, n] = cardsAt(g, positions, zoom).filter(card => card.id === 'c' || card.id === 'n');
      return Math.hypot(n.x - c.x, n.y - c.y) - c.width / 2 - n.width / 2;
    };

    it('leaves the new card where it is when its own label shows', () => {
      const start = { a: { x: 0, y: 0 }, b: { x: 230, y: 0 }, c: { x: 0, y: 400 }, n: { x: 600, y: 400 } };
      expect(problems(g, new Map(Object.entries(start)), zoom).hidden).toEqual([ab]);
      for (const positions of settle(start)) expect(positions.get('n')).toEqual(start.n);
    });

    it('moves the new card only as far as its own label needs, and only once', () => {
      const start = { a: { x: 0, y: 0 }, b: { x: 230, y: 0 }, c: { x: 0, y: 400 }, n: { x: 260, y: 400 } };
      expect(problems(g, new Map(Object.entries(start)), zoom).hidden).toEqual([ab, cn]);
      const [first, ...later] = settle(start);
      expect(problems(g, first, zoom).hidden).toEqual([ab]);
      // Its label's gap and some room to spare, beside the card it is linked to.
      expect(gapToC(first)).toBeLessThan(1.5 * labelGap(g.drawn.find(edge => edge.id === cn)!.label, zoom));
      for (const positions of later) expect(positions.get('n')).toEqual(first.get('n'));
    });
  });
});

// Item ids break ties in the organizer and in the label order, and real ids are
// random, so the room for labels must not depend on them. These seeds gave
// orders where a label stayed hidden: the component spread was taken at an
// unchecked 1.1 slack, and the finished layout was never checked as a whole.
describe('label room whatever the item ids', () => {
  const renamed = (shape: LabelShape, seed: number): LabelShape => {
    let state = seed;
    const next = () => (state = (state * 1103515245 + 12345) % 2147483648);
    const key = new Map(shape.items.map(item => [item.key, next().toString(16).padStart(8, '0')]));
    return {
      ...shape,
      items: shape.items.map(item => ({ ...item, key: key.get(item.key)! })),
      edges: shape.edges.map(edge => ({ ...edge, source: key.get(edge.source)!, target: key.get(edge.target)! })),
    };
  };
  const orders = LABEL_SHAPES.filter(shape => ['Launch checklist', 'Two connected hubs'].includes(shape.name))
    .flatMap(shape => [3, 10, 29, 36, 78].map(seed => [shape.name, seed, shape] as const));
  it.each(orders)('%s with ids from seed %i: every label shows after Organize', (_name, seed, shape) => {
    const g = graph(renamed(shape, seed));
    for (const screen of Object.keys(SCREENS) as Screen[]) {
      const phone = screen === 'iPhone';
      const options = { ...g, viewport: SCREENS[screen] };
      const organized = organizeWithLabelRoom(g.items, g.edges, { ...options, floor: phone ? ORGANIZED_ZOOM_FLOOR : SMALL_GRAPH_ZOOM_FLOOR });
      expect(problems(g, organized.positions, organized.zoom), `organized on ${screen}`).toEqual(NONE);
    }
  });
});

describe('wiresThroughCards', () => {
  const card = (id: string, x: number, y = 0): LabelCard => ({ id, x, y, width: 200, height: 80 });
  const edge = { id: 'e', source: 'a', target: 'c', label: { width: 60, height: 24 } };
  const placed = (cards: LabelCard[]) => placeGraphLabels(cards, [edge], { zoom: 1 }).routes;

  it('finds the middle card of three in a row, and only that one', () => {
    const cards = [card('a', 0), card('b', 400), card('c', 800)];
    expect(wiresThroughCards(cards, [edge], placed(cards))).toEqual(['e × b']);
  });

  it('ignores a card the wire passes beside, or only grazes', () => {
    const beside = [card('a', 0), card('b', 400, 120), card('c', 800)];
    expect(wiresThroughCards(beside, [edge], placed(beside))).toEqual([]);
    // The box is 80 high, so its edge is 40 from the wire; the 2-unit inset
    // makes 38 the first distance that does not count.
    const grazing = [card('a', 0), card('b', 400, 39), card('c', 800)];
    expect(wiresThroughCards(grazing, [edge], placed(grazing))).toEqual([]);
    const inside = [card('a', 0), card('b', 400, 37), card('c', 800)];
    expect(wiresThroughCards(inside, [edge], placed(inside))).toEqual(['e × b']);
  });
});

describe('organizeWithLabelRoom keeps wires off cards (#283)', () => {
  // Before the wire pass the dense cluster drew 12 or 13 wires through cards
  // on every screen and the two hubs 2 on desktop. In the dense cluster a few
  // cards sit where two wires cross; clearing one wire puts them on the other.
  const allowed = (name: string) => (name === 'Dense cluster of 30' ? 3 : 0);
  it.each(cases)('%s on %s: wires run through no card (dense cluster: at most 3) at the framed zoom and at 100%%', (name, screen, shape) => {
    const g = graph(shape);
    for (const floor of [ORGANIZED_ZOOM_FLOOR, SMALL_GRAPH_ZOOM_FLOOR]) {
      const result = organizeWithLabelRoom(g.items, g.edges, { ...g, viewport: SCREENS[screen], floor });
      for (const zoom of [result.zoom, 1]) {
        const cards = cardsAt(g, result.positions, zoom);
        const through = wiresThroughCards(cards, g.drawn, placeGraphLabels(cards, g.drawn, { zoom }).routes);
        expect(through.length, `floor ${floor}, zoom ${zoom}: ${through.join(', ')}`).toBeLessThanOrEqual(allowed(name));
      }
    }
  });
});

describe('clearWiresOffCards: what a move is judged by', () => {
  // Three cards in a row, a wire from the first to the last. The middle card
  // sits 60 below the wire: clear of it when it is 80 high (zoom 0.5 here),
  // on it when it is 160 high (100%).
  type Node = { id: string };
  const nodes: Node[] = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];
  const wire: LabelEdge[] = [{ id: 'e', source: 'a', target: 'c', label: { width: 60, height: 24 } }];
  const dimensionsAt = (_node: Node, scale: number) => ({ width: 200, height: 160 * scale });
  const start = () => new Map([['a', { x: 0, y: 0 }], ['b', { x: 400, y: 60 }], ['c', { x: 800, y: 0 }]]);
  const through = (points: Points, zoom: number) => {
    const cards = nodes.map(node => ({ id: node.id, ...points.get(node.id)!, ...dimensionsAt(node, zoom) }));
    return wiresThroughCards(cards, wire, placeGraphLabels(cards, wire, { zoom }).routes);
  };
  const options = (viewport: { width: number; height: number }) => ({ dimensionsAt, viewport, labelFor: () => null });

  it('counts wires at 100% as well as at the framed zoom', () => {
    const positions = start();
    expect(through(positions, 0.5)).toEqual([]);
    expect(through(positions, 1)).toEqual(['e × b']);
    const moved = clearWiresOffCards(nodes, positions, wire, options({ width: 2000, height: 2000 }), 0.5, { remaining: WIRE_CLEAR_CHECKS });
    expect(moved.get('b')).not.toEqual(positions.get('b'));
    expect(through(moved, 1)).toEqual([]);
  });

  it('keeps no move that makes the layout fit the screen worse, before any floor', () => {
    // A wide, short screen: the layout's height decides the fit, so moving the
    // middle card off the row frames the graph further out (0.269 to 0.230 at
    // height 60). Both fits are under every zoom floor (0.65 and 0.34), so a
    // fit compared after the floor clamps it would see no change and take the move.
    const positions = start();
    expect(through(positions, 1)).toEqual(['e × b']);
    const roomy = clearWiresOffCards(nodes, positions, wire, options({ width: 4000, height: 4000 }), 1, { remaining: WIRE_CLEAR_CHECKS });
    expect(roomy.get('b')).not.toEqual(positions.get('b'));
    const framing = options({ width: 4000, height: 60 });
    expect(framedZoom(nodes, roomy, framing, 0)).toBeLessThan(framedZoom(nodes, positions, framing, 0));
    expect(framedZoom(nodes, positions, framing, 0)).toBeLessThan(SMALL_GRAPH_ZOOM_FLOOR);
    expect(clearWiresOffCards(nodes, positions, wire, framing, 1, { remaining: WIRE_CLEAR_CHECKS })).toBe(positions);
  });
});
