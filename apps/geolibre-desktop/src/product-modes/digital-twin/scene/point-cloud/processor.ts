import type { TwinCoordinate } from "../types";
export interface PreparedPoints { positions: Float32Array; colors?: Float32Array; origin: number[]; points: number; bytes: number }
export interface PointProcessor {
  load(id: number, buffer: ArrayBuffer, points: number, origin: TwinCoordinate): Promise<PreparedPoints>;
  project(id: number, origin: TwinCoordinate): Promise<PreparedPoints>;
  cancel(id: number): void;
  remove(id: number): void;
  dispose(): void;
}

/** One worker owns ECEF offsets; only render buffers cross back to Babylon. */
export function createPointProcessor(): PointProcessor {
  let worker: Worker;
  let crashed = false;
  let sequence = 0, current = 0, disposed = false;
  interface Task { command: "load" | "project"; request: number; id: number; origin: TwinCoordinate; buffer?: ArrayBuffer; points?: number; resolve(value: PreparedPoints): void; reject(error: Error): void }
  const pending = new Map<number,Task>();
  const queue: number[] = [];
  function pump() {
    if (current || disposed) return;
    const request = queue.shift(); if (!request) return;
    const task = pending.get(request);
    if (!task) { pump(); return; }
    current = request;
    const { command,id,origin,buffer,points } = task;
    try { worker.postMessage({ command,request,id,origin,buffer,points },buffer ? [buffer] : []); task.buffer = undefined; }
    catch { pending.delete(request); current = 0; task.reject(new Error("Point worker request failed.")); pump(); }
  }
  const onMessage = (event: MessageEvent<{ request: number; result?: PreparedPoints; error?: string }>) => {
    const task = pending.get(event.data.request);
    pending.delete(event.data.request);
    if (current === event.data.request) current = 0;
    if (task) {
      if (event.data.result) task.resolve(event.data.result); else task.reject(new Error(event.data.error ?? "Point processing failed."));
    }
    pump();
  };
  const fail = () => { for (const task of pending.values()) task.reject(new Error("Point worker stopped.")); pending.clear(); queue.length = 0; current = 0; };
  function start() {
    worker = new Worker(new URL("./point-worker.ts", import.meta.url), { type: "module", name: "survey-point-processing" });
    worker.onmessage = onMessage;
    worker.onerror = () => { crashed = true; worker.terminate(); fail(); };
    crashed = false;
  }
  start();
  function cancel(id: number) {
    for (const [request,task] of pending) if (task.id === id) { pending.delete(request); task.reject(new Error("Point processing cancelled.")); }
    for (let i = queue.length - 1; i >= 0; i--) if (!pending.has(queue[i])) queue.splice(i,1);
  }
  function request(command: "load" | "project", id: number, origin: TwinCoordinate, buffer?: ArrayBuffer, points?: number) {
    return new Promise<PreparedPoints>((resolve,reject) => {
      if (disposed) { reject(new Error("Point worker stopped.")); return; }
      if (crashed) { try { start(); } catch { reject(new Error("Point worker could not restart.")); return; } }
      const request = ++sequence;
      pending.set(request,{command,request,id,origin,buffer,points,resolve,reject});
      queue.push(request); pump();
    });
  }
  return {
    load: (id,buffer,points,origin) => request("load",id,origin,buffer,points),
    project: (id,origin) => request("project",id,origin),
    cancel,
    remove(id) { cancel(id); if (!disposed && !crashed) worker.postMessage({ command: "remove", id }); },
    dispose() { disposed = true; worker.terminate(); fail(); },
  };
}
