import { useEffect, useRef, useState } from 'react';
import type { FrameParams } from './geometry.ts';
import { buildFrameModel, type FrameModel } from './frameModel.ts';

export function useFrameModel(params: FrameParams) {
  const [completed, setCompleted] = useState<{ params: FrameParams; model: FrameModel } | null>(null);
  const submit = useRef<(params: FrameParams) => void>(() => undefined);

  useEffect(() => {
    let worker: Worker | null = null;
    let active: FrameParams | null = null;
    let queued: FrameParams | null = null;

    // Keep at most one in-flight calculation and replace the queued request as the user edits.
    const start = () => {
      if (active || !queued) return;
      const next = queued;
      queued = null;
      if (worker) {
        active = next;
        worker.postMessage(next);
      } else {
        setCompleted({ params: next, model: buildFrameModel(next) });
      }
    };

    try {
      worker = new Worker(new URL('./frameModel.worker.ts', import.meta.url), { type: 'module' });
      worker.onmessage = ({ data }: MessageEvent<FrameModel>) => {
        if (active && !queued) setCompleted({ params: active, model: data });
        active = null;
        start();
      };
      const useFallback = () => {
        worker?.terminate();
        worker = null;
        queued ??= active;
        active = null;
        start();
      };
      worker.onerror = useFallback;
      worker.onmessageerror = useFallback;
    } catch {
      // The same generator is available if the browser cannot start a worker.
    }

    submit.current = (next) => {
      queued = next;
      start();
    };
    return () => {
      worker?.terminate();
    };
  }, []);

  useEffect(() => {
    const timeout = window.setTimeout(() => submit.current(params), 60);
    return () => window.clearTimeout(timeout);
  }, [params]);

  return completed;
}
