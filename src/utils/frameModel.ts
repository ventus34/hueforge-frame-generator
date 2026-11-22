import { generateFrameGeometry, generateSplitFrameParts } from './geometry.ts';
import type { FrameParams, SplitPart } from './geometry.ts';
import { validateFrameParams } from './params.ts';

export type FrameModel =
  | { kind: 'invalid'; errors: string[] }
  | { kind: 'error'; message: string }
  | { kind: 'frame'; geometry: ReturnType<typeof generateFrameGeometry> }
  | { kind: 'split'; parts: SplitPart[] };

export function buildFrameModel(params: FrameParams): FrameModel {
  try {
    const errors = validateFrameParams(params);
    if (errors.length) return { kind: 'invalid', errors };
    return params.splitEnabled
      ? { kind: 'split', parts: generateSplitFrameParts(params) }
      : { kind: 'frame', geometry: generateFrameGeometry(params) };
  } catch (error) {
    return { kind: 'error', message: error instanceof Error ? error.message : 'Unknown geometry error.' };
  }
}
