import type { EventBus } from './EventBus.ts';

/** Changes that arrive together (a visit and its weight) are one pass. */
const CHANGE_DEBOUNCE_MS = 2_000;
/** Catches what no event announces: a device's own state, midnight. */
const TICK_INTERVAL_MS = 60_000;

/** Bus topics that mean the household's record may have moved. */
const CHANGE_TOPICS = ['device.event', 'record.changed'] as const;

export interface PassLoopOptions {
  eventBus: EventBus;
  /** Rebuilds everything from the record and acts on what differs. */
  pass: () => Promise<void>;
  onFailure: (error: unknown) => void;
  /** Runs before the pass each minute asks for, and not before a change's. */
  onTick?: () => void;
}

/**
 * When to compare the household's record with a copy of it kept elsewhere:
 * shortly after a change, and every minute regardless. One pass runs at a
 * time; whatever asks during a pass gets one more after it.
 */
export class PassLoop {
  private readonly options: PassLoopOptions;
  private debounce: NodeJS.Timeout | undefined;
  private interval: NodeJS.Timeout | undefined;
  private running: Promise<void> | undefined;
  private again = false;
  private stopped = false;
  private readonly onChange = () => this.schedule();

  constructor(options: PassLoopOptions) {
    this.options = options;
  }

  /** Does nothing once stopped. */
  start(): void {
    if (this.stopped) return;
    for (const topic of CHANGE_TOPICS) {
      this.options.eventBus.subscribe(topic, this.onChange);
    }
    this.interval = setInterval(() => {
      this.options.onTick?.();
      this.request();
    }, TICK_INTERVAL_MS);
    this.interval.unref();
  }

  /** Resolves once a pass under way has ended. */
  async stop(): Promise<void> {
    this.stopped = true;
    for (const topic of CHANGE_TOPICS) {
      this.options.eventBus.unsubscribe(topic, this.onChange);
    }
    clearTimeout(this.debounce);
    clearInterval(this.interval);
    await this.running;
  }

  private schedule(): void {
    clearTimeout(this.debounce);
    this.debounce = setTimeout(() => this.request(), CHANGE_DEBOUNCE_MS);
    this.debounce.unref();
  }

  private request(): void {
    if (this.stopped) return;
    if (this.running) {
      this.again = true;
      return;
    }
    this.running = this.options
      .pass()
      .catch((error: unknown) => {
        if (!this.stopped) this.options.onFailure(error);
      })
      .finally(() => {
        this.running = undefined;
        if (!this.again) return;
        this.again = false;
        this.request();
      });
  }
}
