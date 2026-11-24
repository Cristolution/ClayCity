import type { EngineEvent } from './types.ts';

export type EventHandler = (event: EngineEvent) => void;

export class EventBus {
  private listeners = new Map<string, Set<EventHandler>>();
  private wildcardListeners = new Set<EventHandler>();

  on(type: string, handler: EventHandler): () => void {
    if (type === '*') {
      this.wildcardListeners.add(handler);
      return () => this.wildcardListeners.delete(handler);
    }
    let set = this.listeners.get(type);
    if (!set) {
      set = new Set();
      this.listeners.set(type, set);
    }
    set.add(handler);
    return () => set?.delete(handler);
  }

  emit(type: string, payload?: Record<string, unknown>): void {
    const evt: EngineEvent = { type, payload };
    const set = this.listeners.get(type);
    if (set) {
      for (const fn of set) fn(evt);
    }
    for (const fn of this.wildcardListeners) fn(evt);
  }

  clear(): void {
    this.listeners.clear();
    this.wildcardListeners.clear();
  }
}
