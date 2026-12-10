import type { FrameParams } from './geometry.ts';

type RailParams = Pick<FrameParams, 'shape' | 'jointType' | 'tBorder' | 'sShelf' | 'maxPartLength' | 'hangerDiameter'>;
type Span = { min: number; max: number };

export const HALF_LAP_PROJECTION = 7.5;
const DOVETAIL_CLEARANCE = 0.15;
const JOINT_MARGIN = 0.25;
const EPSILON = 1e-8;

export function getMiterFactor(shape: FrameParams['shape']): number {
  return shape === 'hex' ? 1 / Math.sqrt(3) : 1;
}

function dovetailDepth(borderWidth: number): number {
  return Math.min(8, borderWidth);
}

/** An interlocking tongue or socket traced across the border, from the outside in. */
export function getDovetailContour(borderWidth: number, seam: number, socket: boolean): [number, number][] {
  const clearance = socket ? DOVETAIL_CLEARANCE : 0;
  const base = seam + clearance;
  const tip = base + dovetailDepth(borderWidth);
  const center = borderWidth / 2;
  const head = Math.min(8, center - 0.6) + clearance;
  const neck = (head - clearance) / 2 + clearance;
  return [
    [base, 0], [base, center - neck], [tip, center - head],
    [tip, center + head], [base, center + neck], [base, borderWidth]
  ];
}

export function getBowtieJointLayout(railWidth: number) {
  const size = (railWidth - 2) * 1.4;
  const length = Math.max(4, Math.min(20, size * 0.6));
  const endWidth = Math.max(1.5, Math.min(12, size * 0.4));
  const cornerReach = railWidth / 2 + (length + endWidth) / (2 * Math.sqrt(2));
  return {
    length,
    endWidth,
    cornerClearance: Math.max(railWidth, cornerReach + length / 2) + 0.5,
    minimumJointSpan: length + 0.5
  };
}

/** One half of the key, traced from the lower to the upper point on the seam. */
export function getBowtieMortiseContour(
  railWidth: number,
  seam: number,
  direction: 1 | -1,
  miter: boolean
): [number, number][] {
  const { length, endWidth } = getBowtieJointLayout(railWidth);
  const center = railWidth / 2;
  const cosine = miter ? Math.SQRT1_2 : 1;
  const sine = miter ? Math.SQRT1_2 : 0;
  const neckOffset = endWidth / 4 * cosine;
  const u = seam + (miter ? direction * center : 0);
  return [
    [u - direction * endWidth / 4 * sine, center - neckOffset],
    [u + direction * (length / 2 * cosine - endWidth / 2 * sine), center - length / 2 * sine - endWidth / 2 * cosine],
    [u + direction * (length / 2 * cosine + endWidth / 2 * sine), center - length / 2 * sine + endWidth / 2 * cosine],
    [u + direction * endWidth / 4 * sine, center + neckOffset]
  ];
}

export function bowtieCornerIntersectsBore(railWidth: number, u: number, v: number, radius: number): boolean {
  const contour = getBowtieMortiseContour(railWidth, 0, 1, true);
  let centerInside = true;
  for (const [index, [x, y]] of contour.entries()) {
    const [nextX, nextY] = contour[(index + 1) % contour.length];
    const dx = nextX - x;
    const dy = nextY - y;
    if (dx * (v - y) - dy * (u - x) < 0) centerInside = false;
    const projection = ((u - x) * dx + (v - y) * dy) / (dx * dx + dy * dy);
    const t = Math.max(0, Math.min(1, projection));
    if (Math.hypot(u - x - t * dx, v - y - t * dy) <= radius + 1e-5) return true;
  }
  return centerInside;
}

/** Nominal spans between seams, accounting for the projection on each type of segment. */
export function getSplitRailSpans(params: RailParams): { first: Span; middle: Span; last: Span; jointReach: number } {
  const { jointType, maxPartLength, shape, tBorder, sShelf } = params;
  const railWidth = tBorder + sShelf;
  const miter = getMiterFactor(shape);
  const miterReach = railWidth * miter;
  if (jointType === 'half-lap') {
    const projection = HALF_LAP_PROJECTION;
    const corner = { min: miterReach + projection + JOINT_MARGIN, max: maxPartLength - projection };
    return { first: corner, middle: { min: 2 * projection + JOINT_MARGIN, max: maxPartLength - 2 * projection }, last: corner, jointReach: projection };
  }
  if (jointType === 'dovetail') {
    const depth = dovetailDepth(tBorder);
    const socketReach = Math.max(miterReach + DOVETAIL_CLEARANCE,
      ...getDovetailContour(tBorder, 0, true).map(([u, v]) => u + v * miter));
    return {
      first: { min: miterReach + JOINT_MARGIN, max: maxPartLength - depth },
      middle: { min: depth + DOVETAIL_CLEARANCE + JOINT_MARGIN, max: maxPartLength - depth + DOVETAIL_CLEARANCE },
      last: { min: socketReach + JOINT_MARGIN, max: maxPartLength + DOVETAIL_CLEARANCE },
      jointReach: depth + DOVETAIL_CLEARANCE
    };
  }
  const bowtie = getBowtieJointLayout(railWidth);
  const corner = { min: bowtie.cornerClearance, max: maxPartLength };
  return { first: corner, middle: { min: bowtie.minimumJointSpan, max: maxPartLength }, last: corner, jointReach: bowtie.length / 2 };
}

function intersectSpans(first: Span, second: Span): Span[] {
  const min = Math.max(first.min, second.min);
  const max = Math.min(first.max, second.max);
  return min <= max + EPSILON ? [{ min, max: Math.max(min, max) }] : [];
}

function closestInSpans(spans: Span[], limits: Span, target: number): number | undefined {
  let closest: number | undefined;
  for (const span of spans.flatMap((span) => intersectSpans(span, limits))) {
    const candidate = Math.max(span.min, Math.min(span.max, target));
    if (closest === undefined || Math.abs(candidate - target) < Math.abs(closest - target)) closest = candidate;
  }
  return closest;
}

/** Keep all reachable seam ranges until a complete layout fits, then prefer evenly sized parts. */
export function planSafeSplitBoundaries(params: RailParams, length: number, keepouts: number[] = []): number[] | null {
  if (length <= params.maxPartLength + EPSILON) return [0, length];
  const { first, middle, last, jointReach } = getSplitRailSpans(params);
  if (first.min > first.max || last.min > last.max) return null;

  const lastSeam = length - last.min;
  const maximumParts = 2 + Math.floor((lastSeam - first.min + EPSILON) / middle.min);
  const boreRadius = Math.min(params.hangerDiameter, params.tBorder - 2) / 2;
  const clearance = boreRadius + jointReach + 1;
  const allowed: Span[] = [];
  let min = first.min;
  for (const center of keepouts.toSorted((a, b) => a - b)) {
    const max = Math.min(lastSeam, center - clearance);
    if (min <= max) allowed.push({ min, max });
    min = Math.max(min, center + clearance);
  }
  if (min <= lastSeam) allowed.push({ min, max: lastSeam });

  const reachable: Span[][] = [[{ min: 0, max: 0 }]];
  for (let index = 1; index < maximumParts; index++) {
    const span = index === 1 ? first : middle;
    const next = reachable[index - 1].flatMap((previous) => {
      const step = { min: previous.min + span.min, max: previous.max + span.max };
      return allowed.flatMap((safe) => intersectSpans(step, safe));
    }).sort((a, b) => a.min - b.min);
    if (next.length === 0) return null;
    const merged: Span[] = [];
    for (const range of next) {
      const previous = merged.at(-1);
      if (previous && range.min <= previous.max + EPSILON) previous.max = Math.max(range.max, previous.max);
      else merged.push(range);
    }
    reachable.push(merged);

    const idealSpan = length / (index + 1);
    const seam = closestInSpans(merged, { min: length - last.max, max: lastSeam }, index * idealSpan);
    if (seam === undefined) continue;
    const reversed = [length, seam];
    for (let earlier = index - 1; earlier > 0; earlier--) {
      const boundary = reversed[reversed.length - 1];
      const limits = { min: boundary - middle.max, max: boundary - middle.min };
      reversed.push(closestInSpans(reachable[earlier], limits, earlier * idealSpan)!);
    }
    return [0, ...reversed.reverse()];
  }
  return null;
}
