/**
 * Enumerate safe split boundaries for a straight frame rail.
 *
 * Kept free of geometry imports so parameter validation and mesh generation can
 * share the same seam policy without a runtime import cycle.
 */
export interface SplitSeamPlanInput {
  length: number;
  maxPartLength: number;
  maxNominalSpan: number;
  keepouts: number[];
  seamClearance: number;
  cornerClearance: number;
  minimumJointSpan?: number;
}

export interface SplitSeamPlanResult {
  boundaries: number[] | null;
  /** Matches the geometry planner's targeted corner + hanger failure condition. */
  hangerAndCornerBlocked: boolean;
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

export function planSafeSplitBoundaries(
  input: SplitSeamPlanInput,
  accepts: (boundaries: number[]) => boolean = () => true
): SplitSeamPlanResult {
  const { length, maxPartLength, maxNominalSpan, keepouts, seamClearance, cornerClearance } = input;
  const minimumSegmentSpan = Math.max(input.minimumJointSpan ?? 0, Math.min(10, Math.max(2, maxNominalSpan / 4)));
  let hangerAndCornerBlocked = false;

  if (length <= maxPartLength + 1e-6 && accepts([0, length])) {
    return { boundaries: [0, length], hangerAndCornerBlocked };
  }

  const firstCount = Math.max(2, Math.ceil(length / maxNominalSpan));
  for (let count = firstCount; count <= Math.min(1000, Math.ceil(length / minimumSegmentSpan)); count++) {
    let boundaries: number[] | null = [0];
    const desiredSpan = length / count;

    for (let index = 1; index < count; index++) {
      const previous = boundaries[boundaries.length - 1];
      const remaining = count - index;
      const lower = Math.max(
        previous + minimumSegmentSpan,
        length - remaining * maxNominalSpan,
        index === 1 ? cornerClearance : 0
      );
      const upper = Math.min(
        length - remaining * minimumSegmentSpan,
        previous + maxNominalSpan,
        index === count - 1 ? length - cornerClearance : length
      );
      if (lower > upper + 1e-8) {
        boundaries = null;
        break;
      }

      const target = index * desiredSpan;
      const closest = Math.max(lower, Math.min(upper, target));
      const isSafe = (candidate: number) => candidate >= lower - 1e-8 && candidate <= upper + 1e-8
        && keepouts.every(center => Math.abs(candidate - center) >= seamClearance - 1e-8);
      if (isSafe(closest)) {
        boundaries.push(closest);
        continue;
      }

      const candidates = new Set<number>([lower, upper]);
      for (const center of keepouts) {
        candidates.add(center - seamClearance - 0.1);
        candidates.add(center + seamClearance + 0.1);
      }
      for (let candidate = lower; candidate <= upper; candidate += 0.5) candidates.add(candidate);

      const safeCandidates = [...candidates].filter(isSafe);
      if (safeCandidates.length === 0) {
        if (lower <= upper + 1e-8 && cornerClearance > 0 && keepouts.length > 0) {
          hangerAndCornerBlocked = true;
        }
        boundaries = null;
        break;
      }
      safeCandidates.sort((a, b) => Math.abs(a - target) - Math.abs(b - target));
      boundaries.push(safeCandidates[0]);
    }

    if (boundaries) {
      boundaries.push(length);
      const fits = boundaries.slice(1).every((end, index) => (
        end - boundaries![index] <= maxNominalSpan + 1e-6
      ));
      if (fits && accepts(boundaries)) return { boundaries, hangerAndCornerBlocked };
    }
  }

  return { boundaries: null, hangerAndCornerBlocked };
}
