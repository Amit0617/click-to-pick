import { State } from "mistreevous";

type ActiveWait = {
  remaining: number;
  resolve: (state: State) => void;
};

/** Simulation-time delay action for behavior trees. */
export class WaitController {
  private active: ActiveWait | null = null;

  get isWaiting(): boolean {
    return this.active !== null;
  }

  wait(durationSeconds: number): Promise<State> {
    if (!Number.isFinite(durationSeconds) || durationSeconds < 0) {
      return Promise.resolve(State.FAILED);
    }
    if (this.active) return Promise.resolve(State.FAILED);
    if (durationSeconds === 0) return Promise.resolve(State.SUCCEEDED);

    return new Promise<State>((resolve) => {
      this.active = { remaining: durationSeconds, resolve };
    });
  }

  update(deltaSeconds: number): void {
    if (!this.active) return;
    this.active.remaining -= Math.max(0, deltaSeconds);
    if (this.active.remaining <= 0) {
      const wait = this.active;
      this.active = null;
      wait.resolve(State.SUCCEEDED);
    }
  }

  cancel(): void {
    if (!this.active) return;
    const wait = this.active;
    this.active = null;
    wait.resolve(State.FAILED);
  }
}
