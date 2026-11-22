import type { FrameParams } from './geometry.ts';
import { buildFrameModel } from './frameModel.ts';

self.onmessage = ({ data }: MessageEvent<FrameParams>) => {
  const model = buildFrameModel(data);
  const meshes = model.kind === 'frame' ? [model.geometry] : model.kind === 'split' ? model.parts : [];
  const transfer = meshes.flatMap(({ positions, normals }) => [positions.buffer, normals.buffer]) as ArrayBuffer[];
  self.postMessage(model, { transfer });
};
