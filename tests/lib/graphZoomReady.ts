export async function measureGraphZoom({
  x,
  y,
  scale,
}: {
  x: number;
  y: number;
  scale: number;
}) {
  const start = performance.now();
  const host = document.querySelector('.graph-container')!;
  const svg = host.querySelector(':scope > svg') as SVGSVGElement & {
    __zoom: { k: number };
  };
  const group = host.querySelector('.main-graph-group')!;
  const overview = host.querySelector('.semantic-overview')!;
  const viewport = host.getBoundingClientRect();
  const contains = (a: DOMRect, b: DOMRect) =>
    b.width > 0 &&
    b.height > 0 &&
    b.left >= a.left - 0.5 &&
    b.right <= a.right + 0.5 &&
    b.top >= a.top - 0.5 &&
    b.bottom <= a.bottom + 0.5;
  const visible = (element: Element, stroked = false) => {
    for (
      let current: Element | null = element;
      current;
      current = current.parentElement
    ) {
      const style = getComputedStyle(current);
      if (
        style.display === 'none' ||
        style.visibility !== 'visible' ||
        Number(style.opacity) < 0.99
      )
        return false;
    }
    const box = element.getBoundingClientRect();
    return (
      (stroked
        ? box.width > 0 || box.height > 0
        : box.width > 0 && box.height > 0) &&
      box.right > viewport.left &&
      box.left < viewport.right &&
      box.bottom > viewport.top &&
      box.top < viewport.bottom
    );
  };
  const readable = (element: SVGGraphicsElement) => {
    const matrix = element.getScreenCTM();
    return (
      visible(element) &&
      matrix &&
      parseFloat(getComputedStyle(element).fontSize) *
        Math.hypot(matrix.a, matrix.b) >=
        13.9
    );
  };
  const ready = () => {
    const local = host.querySelector(
      '.local-item-neighborhood[data-active="true"]'
    );
    if (
      Math.abs(svg.__zoom.k - scale) >= 0.00001 ||
      group.getAttribute('data-presentation-scale') !== String(scale) ||
      (overview?.getAttribute('data-active') === 'true') !== scale < 1 ||
      (host.getAttribute('data-overview') === 'true') !== (scale < 1 || !!local)
    )
      return false;
    if (scale < 1) {
      const summaries = Array.from(
        overview.querySelectorAll('[data-lod-group]')
      );
      return (
        summaries.length > 0 &&
        summaries.every(
          card =>
            visible(card) && contains(viewport, card.getBoundingClientRect())
        )
      );
    }
    if (local) {
      const cards = Array.from(
        local.querySelectorAll('[data-local-item-card]')
      );
      const originals = local.querySelectorAll('[data-original-item]');
      const wires = Array.from(local.querySelectorAll('[data-lod-bundle]'));
      return (
        originals.length >= 2 &&
        cards.length <= 7 &&
        cards.every(card => {
          const title = card.querySelector('[data-local-open]')!;
          return (
            visible(card) &&
            contains(viewport, card.getBoundingClientRect()) &&
            parseFloat(getComputedStyle(title).fontSize) >= 18 &&
            Number(getComputedStyle(title).fontWeight) >= 600 &&
            contains(
              card.getBoundingClientRect(),
              title.getBoundingClientRect()
            )
          );
        }) &&
        wires.length > 0 &&
        wires.every(
          wire =>
            visible(wire, true) &&
            getComputedStyle(wire).stroke !== 'none' &&
            Number(getComputedStyle(wire).strokeOpacity) > 0
        )
      );
    }
    const nodes = Array.from(
      host.querySelectorAll<SVGGraphicsElement>('.node')
    ).filter(node => node.style.display !== 'none' && visible(node));
    if (!nodes.length || nodes.length >= 100) return false;
    const cardsReady = nodes.some(node => {
      const box = node.querySelector('.node-bg')!.getBoundingClientRect();
      const titles = Array.from(
        node.querySelectorAll<SVGGraphicsElement>('.node-title-text')
      );
      return (
        node.getAttribute('data-detail') === 'full' &&
        contains(viewport, box) &&
        titles.length > 0 &&
        titles.every(
          title =>
            readable(title) && contains(box, title.getBoundingClientRect())
        )
      );
    });
    const labels = Array.from(
      host.querySelectorAll<SVGGraphicsElement>('.edge-label-group')
    ).filter(label => label.style.display !== 'none' && visible(label));
    return (
      cardsReady &&
      labels.length > 0 &&
      labels.length <= 32 &&
      labels.every(label => {
        const box = label.querySelector('rect')!.getBoundingClientRect();
        const text = label.querySelector<SVGGraphicsElement>('.edge-label')!;
        return (
          contains(viewport, box) &&
          readable(text) &&
          contains(box, text.getBoundingClientRect())
        );
      })
    );
  };
  (window as any).miniMapZoom(x, y, scale);
  return await new Promise<number>((resolve, reject) => {
    let settledFrames = 0;
    const check = () => {
      if (performance.now() - start > 15000) {
        reject(
          new Error('Zoom did not paint readable content within 15 seconds')
        );
        return;
      }
      try {
        settledFrames = ready() ? settledFrames + 1 : 0;
      } catch (error) {
        reject(error);
        return;
      }
      if (settledFrames >= 2) resolve(performance.now() - start);
      else requestAnimationFrame(check);
    };
    requestAnimationFrame(check);
  });
}

/**
 * Times a fixed workload of the kind a zoom does (script, then building and
 * laying out a few thousand elements), so a latency budget can tell a slow test
 * machine from slow code. Run it in a blank page of the same browser
 * (runnerSpeed in large-graph-symbols.spec.ts), so the app's styles and
 * pending work cannot feed into it. Returns the median of five rounds, in ms.
 */
export async function measureRunnerSpeed() {
  const host = document.createElement('div');
  host.style.cssText =
    'position:absolute;left:-10000px;top:0;width:800px;contain:layout style;';
  document.body.appendChild(host);
  const rounds: number[] = [];
  try {
    for (let round = 0; round < 5; round++) {
      const start = performance.now();
      let acc = 0;
      for (let i = 0; i < 15_000_000; i++)
        acc += Math.sqrt(i * (round + 1)) % 7;
      const fragment = document.createDocumentFragment();
      for (let i = 0; i < 2000; i++) {
        const element = document.createElement('div');
        element.textContent = `item ${i} ${Math.round(acc) % 10}`;
        element.style.width = `${40 + (i % 50)}px`;
        fragment.appendChild(element);
      }
      host.replaceChildren(fragment);
      let height = 0;
      for (const child of Array.from(host.children).slice(
        0,
        200
      ) as HTMLElement[]) {
        child.style.paddingLeft = `${height % 9}px`;
        height += child.offsetHeight; // forces a layout of all 2000 elements
      }
      rounds.push(performance.now() - start);
    }
  } finally {
    host.remove();
  }
  rounds.sort((a, b) => a - b);
  return rounds[2];
}

// A zoom has a 5 s budget on a reference-speed runner. Shared CI runners are
// sometimes slow for a whole job (run 42756334084: the sequence took 408 s
// instead of ~283 s and a dense zoom 5.9 s), so the budget scales with
// measureRunnerSpeed: never below 5 s, at most twice that. RUNNER_REFERENCE_MS
// is the slowest normal GitHub-hosted runner seen: 36 samples from 12 runners
// of the large-symbols sequence (run 42764510479) took 98-255 ms, in hardware
// classes near 100, 160, 210 and 250 ms. So every sampled runner gets a plain
// 5 s, and only one slower than all of them gets more.
export const ZOOM_BUDGET_MS = 5000;
export const RUNNER_REFERENCE_MS = 255;

export function zoomBudget(calibrationMs: number) {
  if (!Number.isFinite(calibrationMs) || calibrationMs <= 0)
    throw new Error(
      `Runner calibration must be a positive time, got ${calibrationMs}`
    );
  const slowdown = Math.min(
    2,
    Math.max(1, calibrationMs / RUNNER_REFERENCE_MS)
  );
  const budgetMs = ZOOM_BUDGET_MS * slowdown;
  return {
    calibrationMs,
    referenceMs: RUNNER_REFERENCE_MS,
    budgetMs,
    describe: (what: string) =>
      `${what} must finish within ${ZOOM_BUDGET_MS / 1000} s on a reference-speed runner (${Math.round(budgetMs)} ms here: workload ${Math.round(calibrationMs)} ms vs reference ${RUNNER_REFERENCE_MS} ms)`,
  };
}

// What ran on the page's main thread during one zoom (#335). A CI zoom once
// took 11.4 s with a ~9.5 s stall in which no frame was drawn, and the runner
// calibration cannot see that. Long Animation Frames (Chromium 123+) name the
// scripts behind every frame over 50 ms at almost no cost, where a full trace
// would slow the very zoom it measures. startMainThreadRecord runs in the
// app's page just before the zoom, readMainThreadRecord just after, and
// summarizeMainThread turns the raw entries into the timing file's mainThread.
// Work that ended before the record started is not in it. A recorder failure
// is caught by the spec, so it never replaces the zoom's own result.
//
// Reading it:
// - startMs is from the record's start. A frame that began before the zoom and
//   ended inside it has a negative startMs; the two frames the read waits after
//   the zoom are in it too, so a startMs past the zoom's elapsed time is after
//   the zoom. The totals include both.
// - A script entry names the entry point the browser ran (an rAF callback, a
//   timer, an event listener), with its URL and character position in the
//   built bundle, not the app function that was slow. The minimap zoom starts a
//   d3 transition, so its work shows as d3's timer callback: a lead, not a
//   verdict on which function stalled.
// - Work done synchronously inside the page.evaluate call itself is not a
//   task the browser reports: at best it shows as a long frame with no
//   scripts, zero blocking and no long task, and with no frame to draw it is
//   not recorded at all. Today the zoom call does almost nothing synchronously,
//   so a long frame with no scripts is most likely style, layout, paint or the
//   browser, or many scripts each under the API's 5 ms reporting floor.
// - The read waits at most 2 s. If the page stalls for longer after the zoom,
//   that stall's frame may not be reported yet and is missing from the record.
export type MainThreadScript = {
  invoker: string;
  invokerType: string;
  sourceURL: string;
  sourceFunctionName: string;
  sourceCharPosition: number;
  startMs: number;
  durationMs: number;
  forcedStyleAndLayoutMs: number;
};
export type MainThreadFrame = {
  startMs: number;
  durationMs: number;
  blockingMs: number;
  renderStartMs: number;
  styleAndLayoutStartMs: number;
  scripts: MainThreadScript[];
};
export type MainThreadRecord = {
  supported: { longAnimationFrame: boolean; longTask: boolean };
  frames: MainThreadFrame[];
  tasks: { startMs: number; durationMs: number }[];
  dropped: number;
};

export function startMainThreadRecord() {
  type Raw = PerformanceEntry & Record<string, any>;
  const w = window as Window & { __mainThreadRecord?: any };
  w.__mainThreadRecord?.stop?.();
  const types = PerformanceObserver.supportedEntryTypes ?? [];
  const origin = performance.now();
  const limit = 400;
  const at = (time: number) => Math.round((time - origin) * 10) / 10;
  const record = {
    supported: {
      longAnimationFrame: types.includes('long-animation-frame'),
      longTask: types.includes('longtask'),
    },
    frames: [] as { durationMs: number; [key: string]: unknown }[],
    tasks: [] as { durationMs: number; [key: string]: unknown }[],
    dropped: 0,
    observers: [] as PerformanceObserver[],
    flush: () => {},
    stop: () => {},
  };
  // Past the limit the shortest entry gives way, so a late stall is kept.
  type Timed = { durationMs: number; [key: string]: unknown };
  const keep = (list: Timed[], entry: Timed) => {
    if (list.length < limit) return void list.push(entry);
    record.dropped++;
    let shortest = 0;
    for (let i = 1; i < list.length; i++) if (list[i].durationMs < list[shortest].durationMs) shortest = i;
    if (list[shortest].durationMs < entry.durationMs) list[shortest] = entry;
  };
  const take = (entry: Raw) => {
    if (entry.startTime + entry.duration < origin) return;
    if (entry.entryType === 'longtask') {
      keep(record.tasks, { startMs: at(entry.startTime), durationMs: entry.duration });
      return;
    }
    keep(record.frames, {
      startMs: at(entry.startTime),
      durationMs: entry.duration,
      blockingMs: entry.blockingDuration ?? 0,
      renderStartMs: entry.renderStart ? at(entry.renderStart) : -1,
      styleAndLayoutStartMs: entry.styleAndLayoutStart ? at(entry.styleAndLayoutStart) : -1,
      scripts: Array.from((entry.scripts ?? []) as Raw[]).map(script => ({
        invoker: String(script.invoker ?? ''),
        invokerType: String(script.invokerType ?? ''),
        sourceURL: String(script.sourceURL ?? ''),
        sourceFunctionName: String(script.sourceFunctionName ?? ''),
        sourceCharPosition: Number(script.sourceCharPosition ?? -1),
        startMs: at(script.startTime),
        durationMs: script.duration,
        forcedStyleAndLayoutMs: script.forcedStyleAndLayoutDuration ?? 0,
      })),
    });
  };
  for (const type of ['long-animation-frame', 'longtask']) {
    if (!types.includes(type)) continue;
    const observer = new PerformanceObserver(list => list.getEntries().forEach(take));
    observer.observe({ type, buffered: false });
    record.observers.push(observer);
  }
  record.flush = () =>
    record.observers.forEach(observer => observer.takeRecords().forEach(take as (entry: PerformanceEntry) => void));
  record.stop = () => {
    record.flush();
    record.observers.forEach(observer => observer.disconnect());
    record.observers = [];
  };
  w.__mainThreadRecord = record;
}

// A long animation frame is reported only after the frame is presented, a
// frame or two after the work: a zoom that settles in the frame after a stall
// would otherwise lose it. Two more frames and a task pass before the read
// (outside the timed zoom).
export async function readMainThreadRecord(): Promise<MainThreadRecord | null> {
  const record = (window as Window & { __mainThreadRecord?: any }).__mainThreadRecord;
  if (!record) return null;
  // At most 2 s: a page that stopped drawing must not hold the test until its
  // timeout and replace the zoom's own error.
  await new Promise<void>(resolve => {
    setTimeout(resolve, 2000);
    requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(resolve, 0)));
  });
  record.stop();
  delete (window as Window & { __mainThreadRecord?: any }).__mainThreadRecord;
  const { supported, frames, tasks, dropped } = record;
  return { supported, frames, tasks, dropped };
}

const roundMs = (ms: number) => Math.round(ms * 10) / 10;

export function summarizeMainThread(record: MainThreadRecord | null, top = 8) {
  if (!record) return { recorded: false as const };
  const sum = (values: number[]) => roundMs(values.reduce((a, b) => a + b, 0));
  const max = (values: number[]) => roundMs(values.reduce((a, b) => Math.max(a, b), 0));
  const scriptTotals = new Map<string, { calls: number; durationMs: number; forcedStyleAndLayoutMs: number }>();
  for (const frame of record.frames)
    for (const script of frame.scripts) {
      const key = [
        script.sourceFunctionName || '(anonymous)',
        script.invoker,
        script.sourceURL &&
          `${script.sourceURL}${script.sourceCharPosition >= 0 ? `:${script.sourceCharPosition}` : ''}`,
      ]
        .filter(Boolean)
        .join(' ');
      const total = scriptTotals.get(key) ?? { calls: 0, durationMs: 0, forcedStyleAndLayoutMs: 0 };
      total.calls++;
      total.durationMs += script.durationMs;
      total.forcedStyleAndLayoutMs += script.forcedStyleAndLayoutMs;
      scriptTotals.set(key, total);
    }
  return {
    recorded: true as const,
    supported: record.supported,
    dropped: record.dropped,
    longFrames: record.frames.length,
    longFramesMs: sum(record.frames.map(frame => frame.durationMs)),
    longestFrameMs: max(record.frames.map(frame => frame.durationMs)),
    blockingMs: sum(record.frames.map(frame => frame.blockingMs)),
    longTasks: record.tasks.length,
    longTasksMs: sum(record.tasks.map(task => task.durationMs)),
    longestTaskMs: max(record.tasks.map(task => task.durationMs)),
    topScripts: [...scriptTotals.entries()]
      .sort((a, b) => b[1].durationMs - a[1].durationMs)
      .slice(0, top)
      .map(([script, total]) => ({
        script,
        calls: total.calls,
        durationMs: roundMs(total.durationMs),
        forcedStyleAndLayoutMs: roundMs(total.forcedStyleAndLayoutMs),
      })),
    longestFrames: [...record.frames]
      .sort((a, b) => b.durationMs - a.durationMs)
      .slice(0, top)
      .map(frame => ({
        ...frame,
        durationMs: roundMs(frame.durationMs),
        blockingMs: roundMs(frame.blockingMs),
        scripts: frame.scripts.map(script => ({
          ...script,
          durationMs: roundMs(script.durationMs),
          forcedStyleAndLayoutMs: roundMs(script.forcedStyleAndLayoutMs),
        })),
      })),
  };
}

// One short paragraph of summarizeMainThread for a failure message. The job log
// prints a failed case's message, while the timing file is only in an artifact
// that not every machine can download (#335), so a stalled zoom must say there
// what ran on the main thread.
export function describeMainThread(
  summary: ReturnType<typeof summarizeMainThread>,
  top = 3
): string {
  if (!summary.recorded) return 'main thread: not recorded';
  const unsupported = Object.entries(summary.supported)
    .filter(([, ok]) => !ok)
    .map(([name]) => name);
  const parts = [
    `main thread: ${summary.longFrames} long frames ${summary.longFramesMs} ms (longest ${summary.longestFrameMs} ms, blocking ${summary.blockingMs} ms)`,
    `${summary.longTasks} long tasks ${summary.longTasksMs} ms (longest ${summary.longestTaskMs} ms)`,
  ];
  if (summary.dropped) parts.push(`${summary.dropped} entries dropped`);
  if (unsupported.length) parts.push(`unsupported: ${unsupported.join(', ')}`);
  const scripts = summary.topScripts
    .slice(0, top)
    .map(
      ({ script, calls, durationMs, forcedStyleAndLayoutMs }) =>
        `${script.replace(/https?:\/\/[^/\s]+/g, '')} x${calls} ${durationMs} ms (layout ${forcedStyleAndLayoutMs} ms)`
    );
  return `${parts.join('; ')}${scripts.length ? `; top scripts: ${scripts.join('; ')}` : '; no script over the threshold'}`;
}
