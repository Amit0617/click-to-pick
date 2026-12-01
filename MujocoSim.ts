/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import * as THREE from "three";
import { IkSystem } from "./IkSystem";
import { RenderSystem } from "./RenderSystem";
import { RobotLoader } from "./RobotLoader";
import { SelectionManager } from "./SelectionManager";
import { SequenceAnimator } from "./SequenceAnimator";
import { MujocoData, MujocoModel, MujocoModule } from "./types";
import { getName } from "./utils/StringUtils";

import { ROBOT_CONFIGS, RobotSpec, DEFAULT_ROBOT_ID } from "./robots";

/**
 * MujocoSim: The Central Orchestrator.
 * Manages the connection between the MuJoCo WASM engine and the Three.js visualization.
 */
export class MujocoSim {
  mujoco: MujocoModule;
  mjModel: MujocoModel | null = null;
  mjData: MujocoData | null = null;
  mjvOption: InstanceType<MujocoModule["MjvOption"]>;

  renderSys: RenderSystem;
  ikSys: IkSystem;
  selectionManager: SelectionManager;
  sequenceAnimator: SequenceAnimator;

  frameId: number | null = null;
  paused = false;
  gripperActuatorId = -1;
  speedMultiplier = 1;

  currentRobotId: string;
  currentSpec: RobotSpec;

  private userIkEnabled = false;

  // Gizmo Interpolation State
  private gizmoAnim = {
    active: false,
    startPos: new THREE.Vector3(),
    endPos: new THREE.Vector3(),
    startRot: new THREE.Quaternion(),
    endRot: new THREE.Quaternion(),
    startTime: 0,
    duration: 1000,
  };

  constructor(
    container: HTMLElement,
    mujocoInstance: MujocoModule,
    initialSpec: RobotSpec,
  ) {
    this.mujoco = mujocoInstance;
    this.mjvOption = new this.mujoco.MjvOption();

    this.renderSys = new RenderSystem(container, this.mujoco);
    this.selectionManager = new SelectionManager(
      this.renderSys.scene,
      this.renderSys.renderer,
      this.renderSys.camera,
      container,
    );

    this.currentSpec = initialSpec;
    this.currentRobotId = initialSpec.id;

    this.ikSys = new IkSystem(
      this.mujoco,
      this.renderSys.camera,
      this.renderSys.renderer.domElement,
      this.renderSys.controls,
      this.currentSpec,
    );
    this.renderSys.simGroup.add(this.ikSys.target);
    this.renderSys.scene.add(this.ikSys.control.getHelper());

    this.sequenceAnimator = new SequenceAnimator();

    this.renderSys.initLights();
  }

  async init(
    robotId = DEFAULT_ROBOT_ID,
    sceneFile = "scene.xml",
    onProgress?: (msg: string) => void,
  ) {
    this.currentRobotId = robotId;
    this.currentSpec = ROBOT_CONFIGS[robotId] || ROBOT_CONFIGS[DEFAULT_ROBOT_ID];

    const loader = new RobotLoader(this.mujoco);
    const { isStacking } = await loader.load(robotId, sceneFile, onProgress);

    try {
      this.mjModel = this.mujoco.MjModel.loadFromXML(`/working/${sceneFile}`);
      this.mjData = new this.mujoco.MjData(this.mjModel);
    } catch (e: unknown) {
      throw new Error(`Failed to load model: ${(e as Error).message}`);
    }

    if (this.mjModel) {
      this.ikSys.setRobot(this.currentSpec.id);
      this.ikSys.gripperSiteId = null;
      this.gripperActuatorId = -1;

      const tcpName = (this.currentSpec.tcpSiteName || "tcp").toLowerCase();
      for (let i = 0; i < this.mjModel.nsite; i++) {
        const siteName = getName(
          this.mjModel,
          this.mjModel.name_siteadr[i],
        ).toLowerCase();
        if (siteName === tcpName) {
          this.ikSys.gripperSiteId = i;
          break;
        }
      }
      if (this.ikSys.gripperSiteId === null) {
        for (let i = 0; i < this.mjModel.nsite; i++) {
          const siteName = getName(
            this.mjModel,
            this.mjModel.name_siteadr[i],
          ).toLowerCase();
          if (
            siteName.includes("tcp") ||
            siteName.includes("attachment_site")
          ) {
            this.ikSys.gripperSiteId = i;
            break;
          }
        }
      }

      const gripperName = (
        this.currentSpec.gripperActuatorName || "gripper"
      ).toLowerCase();
      for (let i = 0; i < this.mjModel.nu; i++) {
        const actName = getName(
          this.mjModel,
          this.mjModel.name_actuatoradr[i],
        ).toLowerCase();
        if (
          actName === gripperName ||
          actName.includes("gripper") ||
          actName.includes("finger")
        ) {
          this.gripperActuatorId = i;
          break;
        }
      }

      // Set Initial Pose
      this.setInitialPose();

      this.mujoco.mj_forward(this.mjModel, this.mjData!);
      this.renderSys.initScene(this.mjModel);
      this.ikSys.init(this.mjModel, this.mjData!);
      this.ikSys.syncToSite(this.mjData!);

      this.sequenceAnimator.reset();
      this.sequenceAnimator.init(
        this.mjModel,
        isStacking,
        (addr) => getName(this.mjModel!, addr),
        this.currentSpec,
      );

      this.startLoop();
    }
  }

  private setInitialPose() {
    if (!this.mjModel || !this.mjData) return;
    const initVals = this.currentSpec.initialJoints;

    for (let i = 0; i < Math.min(initVals.length, this.mjModel.nu); i++) {
      this.mjData.ctrl[i] = initVals[i];
      const jointId = this.mjModel.actuator_trnid[2 * i];
      if (jointId >= 0 && jointId < this.mjModel.njnt) {
        const qposAdr = this.mjModel.jnt_qposadr[jointId];
        this.mjData.qpos[qposAdr] = initVals[i];
      }
    }
  }

  private randomizeCubes() {
    if (!this.mjModel || !this.mjData) return;
    const positions: Array<{ x: number; y: number }> = [];

    for (let i = 0; i < this.mjModel.nbody; i++) {
      const name = getName(this.mjModel, this.mjModel.name_bodyadr[i]);
      if (name.startsWith("cube")) {
        let x = 0;
        let y = 0;
        let valid = false;
        let attempts = 0;
        while (!valid && attempts < 100) {
          const minR = 0.35;
          const maxR = 0.7;
          const r = Math.sqrt(
            Math.random() * (maxR * maxR - minR * minR) + minR * minR,
          );
          const theta = Math.random() * 2 * Math.PI;
          x = r * Math.cos(theta);
          y = r * Math.sin(theta);
          valid = true;
          // Avoid tray base (0.55, 0)
          const distStack = Math.sqrt((x - 0.55) ** 2 + (y - 0) ** 2);
          if (distStack < 0.32) valid = false;

          // Avoid robot base center
          if (Math.sqrt(x * x + y * y) < 0.28) valid = false;

          if (valid) {
            for (const p of positions) {
              if ((p.x - x) ** 2 + (p.y - y) ** 2 < 0.004) {
                valid = false;
                break;
              }
            }
          }
          attempts++;
        }
        if (valid) {
          positions.push({ x, y });

          // Assuming body_jntadr exists in the model wrapper or bindings
          // Standard MuJoCo has body_jntadr.
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          const jntIdVal = (this.mjModel as any).body_jntadr[i];
          if (jntIdVal >= 0) {
            const qp = this.mjModel.jnt_qposadr[jntIdVal];
            this.mjData.qpos[qp] = x;
            this.mjData.qpos[qp + 1] = y;
            this.mjData.qpos[qp + 2] = 0.02;
            // Orientation (Identity)
            this.mjData.qpos[qp + 3] = 1;
            this.mjData.qpos[qp + 4] = 0;
            this.mjData.qpos[qp + 5] = 0;
            this.mjData.qpos[qp + 6] = 0;
          }
        }
      }
    }
  }

  private startLoop() {
    if (this.frameId) cancelAnimationFrame(this.frameId);

    const loop = () => {
      if (!this.mjModel || !this.mjData) {
        this.frameId = requestAnimationFrame(loop);
        return;
      }

      if (this.gizmoAnim.active) {
        const now = performance.now();
        const elapsed = now - this.gizmoAnim.startTime;
        const t = Math.min(elapsed / this.gizmoAnim.duration, 1.0);
        const ease = 1 - Math.pow(1 - t, 3);

        this.ikSys.target.position.lerpVectors(
          this.gizmoAnim.startPos,
          this.gizmoAnim.endPos,
          ease,
        );
        this.ikSys.target.quaternion.slerpQuaternions(
          this.gizmoAnim.startRot,
          this.gizmoAnim.endRot,
          ease,
        );

        if (t >= 1.0) {
          this.gizmoAnim.active = false;
        }
      }

      if (!this.paused) {
        if (this.sequenceAnimator.running) {
          this.sequenceAnimator.update(
            (1 / 60) * this.speedMultiplier,
            this.ikSys.target,
            this.mjData,
            this.gripperActuatorId,
            this.ikSys,
          );
          this.setIkEnabled(false);
        } else {
          this.syncIkState();
          if (this.userIkEnabled) {
            this.ikSys.update(this.mjData);
          } else if (!this.gizmoAnim.active) {
            // When IK target is not being dragged by user, keep it continuously aligned to the physical TCP site
            this.ikSys.syncToSite(this.mjData);
          }
        }

        const startSimTime = this.mjData.time;
        // Allow simulation to run faster than real-time based on speedMultiplier
        while (
          this.mjData.time - startSimTime <
          (1.0 / 60.0) * this.speedMultiplier
        ) {
          this.mujoco.mj_step(this.mjModel, this.mjData);
        }
      }

      this.renderSys.update(this.mjData, this.renderSys.contactMarkers.visible);
      this.frameId = requestAnimationFrame(loop);
    };
    this.frameId = requestAnimationFrame(loop);
  }

  private syncIkState() {
    const shouldCalculate = this.userIkEnabled;
    const shouldShowGizmo =
      this.userIkEnabled &&
      !this.gizmoAnim.active &&
      !this.sequenceAnimator.running;

    this.ikSys.setCalculating(shouldCalculate);
    this.ikSys.setGizmoVisible(shouldShowGizmo);

    if (this.sequenceAnimator.running) {
      this.ikSys.setTargetVisible(true);
    } else if (shouldCalculate) {
      this.ikSys.setTargetVisible(true);
    }
  }

  moveIkTargetTo(pos: THREE.Vector3, duration = 0) {
    if (!this.userIkEnabled) {
      this.setIkEnabled(true);
    }

    const targetPos = new THREE.Vector3(pos.x, pos.y, pos.z + 0.05);
    const targetRot = new THREE.Quaternion().setFromEuler(
      new THREE.Euler(Math.PI, 0, 0),
    );

    if (duration > 0) {
      this.gizmoAnim.active = true;
      this.gizmoAnim.startPos.copy(this.ikSys.target.position);
      this.gizmoAnim.endPos.copy(targetPos);
      this.gizmoAnim.startRot.copy(this.ikSys.target.quaternion);
      this.gizmoAnim.endRot.copy(targetRot);
      this.gizmoAnim.startTime = performance.now();
      this.gizmoAnim.duration = duration;
    } else {
      this.gizmoAnim.active = false;
      this.ikSys.target.position.copy(targetPos);
      this.ikSys.target.quaternion.copy(targetRot);
    }
  }

  /**
   * Read cube body origins directly from the live MuJoCo state.
   * These are simulator ground-truth world coordinates, not image projections.
   */
  getGroundTruthCubePositions(): Array<{ name: string; position: THREE.Vector3 }> {
    if (!this.mjModel || !this.mjData) return [];

    const cubes: Array<{ name: string; position: THREE.Vector3 }> = [];
    for (let bodyId = 0; bodyId < this.mjModel.nbody; bodyId++) {
      const name = getName(this.mjModel, this.mjModel.name_bodyadr[bodyId]);
      if (!name.startsWith("cube")) continue;

      const offset = bodyId * 3;
      cubes.push({
        name,
        position: new THREE.Vector3(
          this.mjData.xpos[offset],
          this.mjData.xpos[offset + 1],
          this.mjData.xpos[offset + 2],
        ),
      });
    }
    return cubes;
  }

  pickupItems(
    positions: THREE.Vector3[],
    markerIds: number[],
    onFinished?: () => void,
  ) {
    if (this.sequenceAnimator && this.mjData) {
      this.ikSys.syncToSite(this.mjData);
      this.sequenceAnimator.start(
        this.ikSys.target,
        this.mjData,
        this.ikSys,
        { positions, markerIds },
        (markerId) => {
          this.renderSys.removeMarkerById(markerId);
        },
        onFinished,
      );
      this.setIkEnabled(false);
    }
  }

  reset() {
    if (!this.mjModel || !this.mjData) return;
    this.renderSys.clearErMarkers();
    this.gizmoAnim.active = false;
    this.sequenceAnimator.reset();
    this.mujoco.mj_resetData(this.mjModel, this.mjData);
    this.setInitialPose();
    this.randomizeCubes();
    this.mujoco.mj_forward(this.mjModel, this.mjData);
    this.ikSys.syncToSite(this.mjData);
  }

  togglePause() {
    return (this.paused = !this.paused);
  }

  setIkEnabled(enabled: boolean) {
    this.userIkEnabled = enabled;
    this.syncIkState();
    if (
      enabled &&
      this.mjData &&
      !this.gizmoAnim.active &&
      !this.sequenceAnimator.running
    ) {
      this.ikSys.syncToSite(this.mjData);
    }
  }

  setSpeedMultiplier(speed: number) {
    this.speedMultiplier = speed;
  }

  setIkSolver(solver: "analytical" | "pyroki" | "dls") {
    this.ikSys.setSolverType(solver);
  }

  getIkSolver(): "analytical" | "pyroki" | "dls" {
    return this.ikSys.solverType;
  }

  getGizmoStats() {
    return this.ikSys.calculating && this.ikSys.target
      ? {
          pos: this.ikSys.target.position.clone(),
          rot: new THREE.Euler().setFromQuaternion(
            this.ikSys.target.quaternion,
          ),
        }
      : null;
  }

  dispose() {
    if (this.frameId) cancelAnimationFrame(this.frameId);
    this.selectionManager.dispose();
    this.renderSys.dispose();
    this.ikSys.dispose();
    if (this.mjvOption) this.mjvOption.delete();
    if (this.mjModel) this.mjModel.delete();
    if (this.mjData) this.mjData.delete();
    try {
      this.mujoco.FS.unmount("/working");
    } catch (e) {
      /* ignore */
    }
  }
}
