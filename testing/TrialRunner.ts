export interface TrialResult {
  trial: number;
  success: boolean;
  durationMs: number;
  error?: string;
}

export type TrialExecutor = (trial: number) => Promise<Omit<TrialResult, "trial">>;

/**
 * Sequential, UI-agnostic coordinator for repeatable simulation trials.
 * Reset, target generation and execution remain owned by the simulation adapter.
 */
export class TrialRunner {
  private cancelled = false;
  private running = false;

  get isRunning(): boolean {
    return this.running;
  }

  cancel(): void {
    this.cancelled = true;
  }

  async run(
    count: number,
    executeTrial: TrialExecutor,
    onProgress?: (completed: number, total: number, result: TrialResult) => void,
  ): Promise<TrialResult[]> {
    if (this.running) throw new Error("A trial batch is already running");
    if (!Number.isInteger(count) || count < 1) {
      throw new Error("Trial count must be a positive integer");
    }

    this.running = true;
    this.cancelled = false;
    const results: TrialResult[] = [];
    try {
      for (let trial = 1; trial <= count && !this.cancelled; trial++) {
        const result = await executeTrial(trial);
        const completed: TrialResult = { trial, ...result };
        results.push(completed);
        onProgress?.(results.length, count, completed);
      }
      return results;
    } finally {
      this.running = false;
    }
  }
}
