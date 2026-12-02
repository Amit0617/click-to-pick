import { State } from "mistreevous";
import { MujocoData } from "../types";

type ActiveCommand = {
  value: number;
  remaining: number;
  resolve: (state: State) => void;
};

/**
 * Timed gripper actuator command.
 *
 * The default values intentionally match the existing SequenceAnimator:
 * 255 = open and 0 = closed. Robot-specific calibration can be supplied
 * through the constructor when the actuator conventions are generalized.
 */
export class GripperController {
  private active: ActiveCommand | null = null;

  constructor(
    private readonly openValue = 255,
    private readonly closedValue = 0,
  ) {}

  get isActive(): boolean {
    return this.active !== null;
  }

  open(durationSeconds: number, data: MujocoData | null, actuatorId: number): Promise<State> {
    return this.command(this.openValue, durationSeconds, data, actuatorId);
  }

  close(durationSeconds: number, data: MujocoData | null, actuatorId: number): Promise<State> {
    return this.command(this.closedValue, durationSeconds, data, actuatorId);
  }

  private command(
    value: number,
    durationSeconds: number,
    data: MujocoData | null,
    actuatorId: number,
  ): Promise<State> {
    if (
      !data ||
      actuatorId < 0 ||
      actuatorId >= data.ctrl.length ||
      this.active ||
      !Number.isFinite(durationSeconds) ||
      durationSeconds <= 0
    ) {
      return Promise.resolve(State.FAILED);
    }

    return new Promise<State>((resolve) => {
      this.active = { value, remaining: durationSeconds, resolve };
      data.ctrl[actuatorId] = value;
    });
  }

  update(deltaSeconds: number, data: MujocoData, actuatorId: number): void {
    const command = this.active;
    if (!command) return;

    data.ctrl[actuatorId] = command.value;
    command.remaining -= Math.max(0, deltaSeconds);

    if (command.remaining <= 0) {
      this.active = null;
      command.resolve(State.SUCCEEDED);
    }
  }

  cancel(): void {
    const command = this.active;
    if (!command) return;
    this.active = null;
    command.resolve(State.FAILED);
  }
}
