import * as THREE from "three";
import { State } from "mistreevous";
import { IkSystem } from "../IkSystem";
import { MujocoData } from "../types";

type ActiveMotion = {
  startPosition: THREE.Vector3;
  targetPosition: THREE.Vector3;
  startQuaternion: THREE.Quaternion;
  targetQuaternion: THREE.Quaternion;
  startJoints: number[];
  targetJoints: number[];
  elapsed: number;
  duration: number;
  cylindrical: boolean;
  resolve: (state: State) => void;
};

/**
 * Executes one Cartesian pose move using the existing IkSystem and MuJoCo
 * actuator controls. Physics remains owned by MujocoSim; update() only writes
 * interpolated controls and the visual TCP target.
 */
export class RobotMotionController {
  private active: ActiveMotion | null = null;
  lastError: string | null = null;

  constructor(
    private readonly ikSystem: IkSystem,
    private readonly target: THREE.Object3D,
  ) {}

  get isMoving(): boolean {
    return this.active !== null;
  }

  moveToPose(
    position: THREE.Vector3,
    orientation: THREE.Quaternion,
    durationSeconds: number,
    data: MujocoData | null,
    options: { cylindrical?: boolean } = {},
  ): Promise<State> {
    if (!data) {
      this.lastError = "Simulation data is unavailable";
      return Promise.resolve(State.FAILED);
    }
    if (this.active) {
      this.lastError = "Another Cartesian motion is already active";
      return Promise.resolve(State.FAILED);
    }
    if (!Number.isFinite(durationSeconds) || durationSeconds <= 0) {
      this.lastError = "Motion duration must be a positive finite number";
      return Promise.resolve(State.FAILED);
    }
    this.lastError = null;

    const startPosition = this.target.position.clone();
    const startQuaternion = this.target.quaternion.clone();
    const startJoints = Array.from(data.qpos.slice(0, 7));
    const targetPosition = position.clone();
    const targetQuaternion = orientation.clone();

    // IkSystem.solve updates its target object while constructing the pose.
    const solution = this.ikSystem.solve(targetPosition, targetQuaternion, startJoints);
    // IK uses the gizmo object as a temporary pose workspace. Restore the
    // visible start pose so interpolation begins without a one-frame jump.
    this.target.position.copy(startPosition);
    this.target.quaternion.copy(startQuaternion);
    this.target.updateMatrixWorld(true);
    if (!solution) {
      const pose = [position.x, position.y, position.z]
        .map((value) => value.toFixed(3))
        .join(", ");
      const seed = startJoints.map((value) => value.toFixed(3)).join(", ");
      this.lastError = `IK could not find a solution for target [${pose}] m from joint seed [${seed}] rad`;
      return Promise.resolve(State.FAILED);
    }

    return new Promise<State>((resolve) => {
      this.active = {
        startPosition,
        targetPosition,
        startQuaternion,
        targetQuaternion,
        startJoints,
        targetJoints: solution,
        elapsed: 0,
        duration: durationSeconds,
        cylindrical: options.cylindrical ?? false,
        resolve,
      };
    });
  }

  /** Move directly to a known joint configuration without invoking IK. */
  moveToJoints(
    targetJoints: number[],
    durationSeconds: number,
    data: MujocoData | null,
    targetPosition?: THREE.Vector3,
    targetQuaternion?: THREE.Quaternion,
  ): Promise<State> {
    if (!data) {
      this.lastError = "Simulation data is unavailable";
      return Promise.resolve(State.FAILED);
    }
    if (this.active) {
      this.lastError = "Another Cartesian motion is already active";
      return Promise.resolve(State.FAILED);
    }
    if (targetJoints.length !== 7 || targetJoints.some((joint) => !Number.isFinite(joint))) {
      this.lastError = "A joint-space target must contain seven finite values";
      return Promise.resolve(State.FAILED);
    }
    if (!Number.isFinite(durationSeconds) || durationSeconds <= 0) {
      this.lastError = "Motion duration must be a positive finite number";
      return Promise.resolve(State.FAILED);
    }

    this.lastError = null;
    const startPosition = this.target.position.clone();
    const startQuaternion = this.target.quaternion.clone();
    const startJoints = Array.from(data.qpos.slice(0, 7));
    return new Promise<State>((resolve) => {
      this.active = {
        startPosition,
        targetPosition: targetPosition?.clone() ?? startPosition.clone(),
        startQuaternion,
        targetQuaternion: targetQuaternion?.clone() ?? startQuaternion.clone(),
        startJoints,
        targetJoints: [...targetJoints],
        elapsed: 0,
        duration: durationSeconds,
        cylindrical: false,
        resolve,
      };
    });
  }

  update(deltaSeconds: number, data: MujocoData): void {
    const motion = this.active;
    if (!motion) return;

    motion.elapsed += Math.max(0, deltaSeconds);
    const progress = Math.min(motion.elapsed / motion.duration, 1);
    const eased = progress * progress * (3 - 2 * progress);

    for (let joint = 0; joint < 7; joint++) {
      data.ctrl[joint] =
        motion.startJoints[joint] +
        (motion.targetJoints[joint] - motion.startJoints[joint]) * eased;
    }

    if (motion.cylindrical) {
      const startRadius = Math.hypot(motion.startPosition.x, motion.startPosition.y);
      const targetRadius = Math.hypot(motion.targetPosition.x, motion.targetPosition.y);
      const startAngle = Math.atan2(motion.startPosition.y, motion.startPosition.x);
      const targetAngle = Math.atan2(motion.targetPosition.y, motion.targetPosition.x);
      let angleDelta = targetAngle - startAngle;
      angleDelta = Math.atan2(Math.sin(angleDelta), Math.cos(angleDelta));

      const radius = startRadius + (targetRadius - startRadius) * eased;
      const angle = startAngle + angleDelta * eased;
      const z = motion.startPosition.z +
        (motion.targetPosition.z - motion.startPosition.z) * eased;
      this.target.position.set(radius * Math.cos(angle), radius * Math.sin(angle), z);
    } else {
      this.target.position.lerpVectors(
        motion.startPosition,
        motion.targetPosition,
        eased,
      );
    }

    this.target.quaternion.slerpQuaternions(
      motion.startQuaternion,
      motion.targetQuaternion,
      eased,
    );

    if (progress >= 1) {
      this.target.position.copy(motion.targetPosition);
      this.target.quaternion.copy(motion.targetQuaternion);
      this.active = null;
      this.lastError = null;
      motion.resolve(State.SUCCEEDED);
    }
  }

  cancel(): void {
    const motion = this.active;
    if (!motion) return;
    this.active = null;
    this.lastError = "Cartesian motion was cancelled";
    motion.resolve(State.FAILED);
  }
}
