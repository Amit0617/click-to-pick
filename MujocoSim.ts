/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import * as THREE from "three";
import { DragStateManager } from "./DragStateManager";
import { IkSystem } from "./IkSystem";
import { RenderSystem } from "./RenderSystem";
import { RobotLoader } from "./RobotLoader";
import { assembleSimulation } from "./SimulationAssembler";
import { SelectionManager } from "./SelectionManager";
import { SequenceAnimator } from "./SequenceAnimator";
import { BehaviorTreeRunner } from "./behavior/BehaviorTreeRunner";
import { RobotMotionController } from "./behavior/RobotMotionController";
import { GripperController } from "./behavior/GripperController";
import { WaitController } from "./behavior/WaitController";
import { buildTargetLoopScenario } from "./behavior/pickAndPlaceScenario";
import { resolvePickAndPlaceTargets } from "./behavior/PickAndPlacePlanner";
import { DEFAULT_PICK_AND_PLACE_TREE } from "./behavior/defaultPickAndPlace";
import { State } from "mistreevous";
import { MujocoData, MujocoModel, MujocoModule, PickTargetSelection } from "./types";
import { getName } from "./utils/StringUtils";
import { DEFAULT_SCENE_COMPONENTS, DEFAULT_STACKING_VARIATION, generateCubePlacements, type SceneComponentToggles, type SceneVariationProfile } from "./scene/DefaultWorkcell";
import { stripGeneratedSceneComponents } from "./scene/SceneComposer";
import type { SceneDefinition } from "./scene/SceneModel";

/** Bodies representing movable task objects, independent of their geometry. */
function isPickableObjectBodyName(name: string): boolean {
  // Keep compatibility with legacy workcells and single-object assets.
  return name.startsWith("cube") || /^item_.+__member__\d+$/.test(name);
}

/** Highest local-Z point of geometry attached to a destination body. */
function getBodyTopSurfaceOffset(model: MujocoModel, bodyId: number): number {
  if (bodyId < 0) return 0.005;
  let top = Number.NEGATIVE_INFINITY;
  for (let geomId = 0; geomId < model.ngeom; geomId++) {
    if (model.geom_bodyid[geomId] !== bodyId) continue;
    const z = model.geom_pos[geomId * 3 + 2] + model.geom_size[geomId * 3 + 2];
    if (Number.isFinite(z)) top = Math.max(top, z);
  }
  return Number.isFinite(top) ? top : 0.005;
}

export interface ExecutionEvent {
  id: number;
  timestamp: number;
  kind: "workflow" | "action" | "target" | "grasp" | "system";
  status: "started" | "succeeded" | "failed" | "cancelled" | "info";
  message: string;
  action?: string;
  target?: { x: number; y: number; z: number };
  details?: Record<string, string | number | boolean | null>;
}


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
  dragStateManager: DragStateManager;
  selectionManager: SelectionManager;
  sequenceAnimator: SequenceAnimator;
  behaviorTreeRunner: BehaviorTreeRunner;
  motionController: RobotMotionController;
  gripperController: GripperController;
  waitController: WaitController;

  frameId: number | null = null;
  paused = false;
  gripperActuatorId = -1;
  speedMultiplier = 1;

  private userIkEnabled = false;
  private lastExecutionError: string | null = null;
  private firstIkEnable = true; // Track first enable to enforce default rotation
  private isStacking = false;
  private sceneVariationProfile: SceneVariationProfile = DEFAULT_STACKING_VARIATION;
  private sceneComponentToggles: SceneComponentToggles = { ...DEFAULT_SCENE_COMPONENTS };
  private sceneDefinition: SceneDefinition | null = null;
  private authoredSceneXml = "";
  private composedSceneXml = "";
  private nextVariationSeed = DEFAULT_STACKING_VARIATION.seed + 1;
  private lastVariationSeed = DEFAULT_STACKING_VARIATION.seed;
  private activeRobotId = "franka_emika_panda";
  private activeScenePreset: "stacking-workcell" | "single-pick-workcell" = "stacking-workcell";
  private trayBodyId = -1;
  private traySurfaceOffset = 0.005;
  private droppedCount = 0;
  private workflowTargets: PickTargetSelection[] = [];
  private targetAcquirer: ((provider: string) => Promise<{ targets: PickTargetSelection[]; markerIds?: number[] }>) | null = null;
  private workflowMarkerIds: number[] = [];
  private workflowTargetIndex = -1;
  private workflowTargetLoopExhausted = false;
  private workflowApproachHeight = 0.45;
  private currentWorkflowPlan: ReturnType<typeof resolvePickAndPlaceTargets> | null = null;
  private workflowTrayPosition = new THREE.Vector3();

  private graspCandidate: { bodyId: number; initialPosition: THREE.Vector3 } | null = null;
  private activeScenarioCallbacks: { onFinished?: () => void; onFailed?: (reason: string) => void } | null = null;
  private lastExecutionAction: {
    name: string;
    status: "running" | "succeeded" | "failed";
    target?: { x: number; y: number; z: number };
    startedAt: number;
    finishedAt?: number;
  } | null = null;
  private executionEvents: ExecutionEvent[] = [];
  private executionEventSequence = 0;
  private readonly maxExecutionEvents = 100;

  private recordExecutionEvent(
    event: Omit<ExecutionEvent, "id" | "timestamp">,
  ): void {
    this.executionEvents.push({
      ...event,
      id: ++this.executionEventSequence,
      timestamp: Date.now(),
    });
    if (this.executionEvents.length > this.maxExecutionEvents) {
      this.executionEvents.splice(0, this.executionEvents.length - this.maxExecutionEvents);
    }
  }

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

  constructor(container: HTMLElement, mujocoInstance: MujocoModule) {
    this.mujoco = mujocoInstance;
    this.mjvOption = new this.mujoco.MjvOption();

    this.renderSys = new RenderSystem(container, this.mujoco);

    this.dragStateManager = new DragStateManager(
      this.renderSys.scene,
      this.renderSys.renderer,
      this.renderSys.camera,
      container,
      this.renderSys.controls,
    );
    this.selectionManager = new SelectionManager(
      this.renderSys.scene,
      this.renderSys.renderer,
      this.renderSys.camera,
      container,
    );

    this.ikSys = new IkSystem(
      this.mujoco,
      this.renderSys.camera,
      this.renderSys.renderer.domElement,
      this.renderSys.controls,
    );
    this.renderSys.simGroup.add(this.ikSys.target);
    this.renderSys.scene.add(this.ikSys.control as unknown as THREE.Object3D);

    this.sequenceAnimator = new SequenceAnimator();
    this.motionController = new RobotMotionController(this.ikSys, this.ikSys.target);
    this.gripperController = new GripperController();
    this.waitController = new WaitController();

    // Both the compatibility batch action and reusable primitives are exposed
    // to scenarios. The default tree still uses the proven legacy batch while
    // new trees can compose MoveToPose/OpenGripper/CloseGripper independently.
    this.behaviorTreeRunner = new BehaviorTreeRunner(
      DEFAULT_PICK_AND_PLACE_TREE,
      {
        ExecutePickAndPlaceBatch: () =>
          this.trackExecutionAction("Pick and place batch", () => this.executeLegacyPickAndPlaceBatch()),
        AcquireTargets: (provider = "ground-truth") => this.trackExecutionAction(
          "Acquire targets", () => this.acquireWorkflowTargets(String(provider)), undefined, { provider: String(provider) },
        ),
        EndTargetLoop: () => { this.workflowTargetLoopExhausted = false; return State.SUCCEEDED; },
        HasNextWorkflowTarget: () => this.workflowTargetIndex + 1 < this.workflowTargets.length,
        SelectNextTarget: () => this.selectNextWorkflowTarget(),
        MoveCurrentTarget: (stage: string, duration = 2, cylindrical = false) =>
          this.moveToWorkflowTarget(stage, duration, cylindrical),
        BeginCurrentGraspVerification: () => {
          const bodyId = this.currentWorkflowBodyId();
          return bodyId === null
            ? State.SUCCEEDED
            : this.trackExecutionAction("Begin grasp verification", () =>
                this.beginGraspVerification(bodyId), undefined, { bodyId });
        },
        VerifyCurrentGrasp: () => {
          const bodyId = this.currentWorkflowBodyId();
          return bodyId === null
            ? State.SUCCEEDED
            : this.trackExecutionAction("Verify grasp", () =>
                this.verifyGrasp(bodyId, 0.015, 0.1), undefined, { bodyId });
        },
        VerifyCurrentObjectRetained: () => {
          const bodyId = this.currentWorkflowBodyId();
          return bodyId === null
            ? State.SUCCEEDED
            : this.trackExecutionAction("Verify object retained", () =>
                this.verifyObjectRetained(bodyId, 0.015), undefined, { bodyId });
        },
        CompleteCurrentTarget: () => this.completeWorkflowTarget(),
        MoveToPose: (
          x: number,
          y: number,
          z: number,
          duration = 1,
          roll = Math.PI,
          pitch = 0,
          yaw = 0,
          cylindrical = false,
        ) =>
          this.trackExecutionAction(
            "Move to pose",
            () => this.motionController.moveToPose(
              new THREE.Vector3(x, y, z),
              new THREE.Quaternion().setFromEuler(
                new THREE.Euler(roll, pitch, yaw, "XYZ"),
              ),
              duration,
              this.mjData,
              { cylindrical },
            ),
            { x, y, z },
          ),
        OpenGripper: (duration = 0.5) => this.workflowTargetLoopExhausted ? State.SUCCEEDED :
          this.trackExecutionAction("Open gripper", () =>
            this.gripperController.open(duration, this.mjData, this.gripperActuatorId)),
        CloseGripper: (duration = 0.5) => this.workflowTargetLoopExhausted ? State.SUCCEEDED :
          this.trackExecutionAction("Close gripper", () =>
            this.gripperController.close(duration, this.mjData, this.gripperActuatorId)),
        BeginGraspVerification: (bodyId: number) =>
          this.trackExecutionAction("Begin grasp verification", () => this.beginGraspVerification(bodyId), undefined, { bodyId }),
        VerifyGrasp: (bodyId: number, minimumLift = 0.015, maximumHorizontalDrift = 0.1) =>
          this.trackExecutionAction("Verify grasp", () =>
            this.verifyGrasp(bodyId, minimumLift, maximumHorizontalDrift), undefined, { bodyId }),
        VerifyObjectRetained: (bodyId: number, minimumLift = 0.015) =>
          this.trackExecutionAction("Verify object retained", () =>
            this.verifyObjectRetained(bodyId, minimumLift), undefined, { bodyId }),
        MoveToHome: (duration = 2) =>
          this.trackExecutionAction("Move to home", () =>
            this.motionController.moveToJoints(
              [1.707, -1.754, 0.003, -2.702, 0.003, 0.951, 2.49],
              duration,
              this.mjData,
              new THREE.Vector3(0, 0, 0.45),
              new THREE.Quaternion().setFromEuler(new THREE.Euler(Math.PI, 0, 0)),
            ),
            { x: 0, y: 0, z: 0.45 },
          ),
        Wait: (duration: number) => this.workflowTargetLoopExhausted ? State.SUCCEEDED :
          this.trackExecutionAction("Wait", () => this.waitController.wait(duration)),
        CompleteTarget: (markerId: number, bodyId = -1) => {
          if (markerId >= 0) this.renderSys.removeMarkerById(markerId);
          this.droppedCount++;
          this.recordExecutionEvent({
            kind: "target",
            status: "succeeded",
            message: "Target placed successfully",
            details: bodyId >= 0 ? { markerId, bodyId } : { markerId },
          });
          return State.SUCCEEDED;
        },
        CompleteBatch: () => {
          this.recordExecutionEvent({
            kind: "workflow",
            status: "succeeded",
            message: "Pick-and-place workflow completed",
          });
          const callbacks = this.activeScenarioCallbacks;
          this.activeScenarioCallbacks = null;
          try { callbacks?.onFinished?.(); }
          catch (error) { console.error("[PickAndPlace] Completion callback failed", error); }
          return State.SUCCEEDED;
        },
      },
    );

    this.renderSys.initLights(this.dragStateManager);
  }

  async init(
    robotId = "franka_emika_panda",
    sceneFile = "scene.xml",
    onProgress?: (msg: string) => void,
    sceneOverride?: string,
    variationProfile: SceneVariationProfile = DEFAULT_STACKING_VARIATION,
    componentToggles: SceneComponentToggles = DEFAULT_SCENE_COMPONENTS,
    sceneDefinition?: SceneDefinition,
  ) {
    const isStacking = robotId === "franka_panda_stack";
    const robotModelId = isStacking ? "franka_emika_panda" : robotId;
    this.activeRobotId = robotModelId;
    this.activeScenePreset = isStacking ? "stacking-workcell" : "single-pick-workcell";
    this.sceneVariationProfile = variationProfile;
    this.sceneComponentToggles = { ...componentToggles };
    this.sceneDefinition = sceneDefinition ?? null;
    this.nextVariationSeed = variationProfile.seed + 1;
    this.lastVariationSeed = variationProfile.seed;
    const loader = new RobotLoader(this.mujoco);
    const { isDouble, authoredSceneXml } = await loader.load(
      robotModelId,
      sceneFile,
      onProgress,
      sceneOverride === undefined ? undefined : stripGeneratedSceneComponents(sceneOverride),
    );
    const robotModelXml = this.mujoco.FS.readFile(`/working/${sceneFile}`, { encoding: "utf8" }) as string;
    const assembly = assembleSimulation({
      robotModelXml,
      scenePreset: this.activeScenePreset,
      variation: variationProfile,
      components: componentToggles,
      seed: variationProfile.seed,
      sceneDefinition,
    });
    this.mujoco.FS.writeFile(`/working/${sceneFile}`, assembly.mjcf);
    this.authoredSceneXml = stripGeneratedSceneComponents(authoredSceneXml);
    this.composedSceneXml = assembly.mjcf;

        try {
            this.mjModel = this.mujoco.MjModel.from_xml_path(`/working/${sceneFile}`);
            this.mjData = new this.mujoco.MjData(this.mjModel);
        } catch (e: unknown) { 
            throw new Error(`Failed to load model: ${(e as Error).message}`); 
        }

    if (this.mjModel) {
      this.isStacking = isStacking;
      this.trayBodyId = -1;
      this.droppedCount = 0;
      this.graspCandidate = null;
      for (let bodyId = 0; bodyId < this.mjModel.nbody; bodyId++) {
        const bodyName = getName(this.mjModel, this.mjModel.name_bodyadr[bodyId]);
        if (bodyName === "stack_base" || (!isStacking && bodyName === "tray")) {
          this.trayBodyId = bodyId;
        }
      }
      this.traySurfaceOffset = getBodyTopSurfaceOffset(this.mjModel, this.trayBodyId);
      this.ikSys.gripperSiteId = -1;
      this.gripperActuatorId = -1;
      for (let i = 0; i < this.mjModel.nsite; i++) {
        if (
          getName(this.mjModel, this.mjModel.name_siteadr[i]).includes("tcp")
        ) {
          this.ikSys.gripperSiteId = i;
          break;
        }
      }
      for (let i = 0; i < this.mjModel.nu; i++) {
        if (
          getName(this.mjModel, this.mjModel.name_actuatoradr[i]).includes(
            "gripper",
          )
        ) {
          this.gripperActuatorId = i;
          break;
        }
      }

      // Set Initial Pose
      this.setInitialPose();

      this.mujoco.mj_forward(this.mjModel, this.mjData!);
      this.renderSys.initScene(this.mjModel);
      this.ikSys.init(this.mjModel, isDouble);
      this.ikSys.syncToSite(this.mjData!);

      this.ikSys.target.quaternion.setFromEuler(new THREE.Euler(Math.PI, 0, 0));
      this.ikSys.target.position.set(0, 0, 0.45);

      this.firstIkEnable = true;

      this.sequenceAnimator.init(this.mjModel, isStacking, (addr) =>
        getName(this.mjModel!, addr),
        this.traySurfaceOffset,
      );

      this.startLoop();
    }
  }

  private setInitialPoseFor(model: MujocoModel, data: MujocoData) {
    const initVals = [1.707, -1.754, 0.003, -2.702, 0.003, 0.951, 2.49, 0.0];
    for (let i = 0; i < Math.min(initVals.length, model.nu); i++) {
      data.ctrl[i] = initVals[i];
      if (model.actuator_trnid[2 * i + 1] === 1) {
        const jointId = model.actuator_trnid[2 * i];
        if (jointId >= 0 && jointId < model.njnt) data.qpos[model.jnt_qposadr[jointId]] = initVals[i];
      }
    }
  }
  private setInitialPose() {
    if (this.mjModel && this.mjData) this.setInitialPoseFor(this.mjModel, this.mjData);
  }

  private randomizeCubes() {
    if (!this.mjModel || !this.mjData) return;

    const cubeBodyIds: number[] = [];
    for (let bodyId = 0; bodyId < this.mjModel.nbody; bodyId++) {
      const name = getName(this.mjModel, this.mjModel.name_bodyadr[bodyId]);
      if (/^cube\d+$/.test(name)) cubeBodyIds.push(bodyId);
    }
    if (cubeBodyIds.length === 0) return;

    // Reset consumes the same variation engine as initial scene composition.
    // The seed advances per reset, making each episode different but reproducible.
    const profile = {
      ...this.sceneVariationProfile,
      objectCount: cubeBodyIds.length,
      keepOutZones: this.sceneComponentToggles["stacking-destination"] === false
        ? this.sceneVariationProfile.keepOutZones.filter(zone => zone.id !== "stack-base-clearance")
        : this.sceneVariationProfile.keepOutZones,
    };
    const seed = this.nextVariationSeed++;
    const placements = generateCubePlacements(profile, seed);
    this.lastVariationSeed = seed;

    placements.forEach((placement, index) => {
      const bodyId = cubeBodyIds[index];
      const jointId = (this.mjModel as unknown as { body_jntadr: Int32Array }).body_jntadr[bodyId];
      if (jointId < 0 || jointId >= this.mjModel!.njnt) {
        throw new Error("Cube body " + placement.name + " has no free joint and cannot be randomized");
      }

      const qpos = this.mjModel!.jnt_qposadr[jointId];
      this.mjData!.qpos[qpos] = placement.x;
      this.mjData!.qpos[qpos + 1] = placement.y;
      this.mjData!.qpos[qpos + 2] = placement.z;
      this.mjData!.qpos[qpos + 3] = 1;
      this.mjData!.qpos[qpos + 4] = 0;
      this.mjData!.qpos[qpos + 5] = 0;
      this.mjData!.qpos[qpos + 6] = 0;
    });
  }

  private startLoop() {
    if (this.frameId) cancelAnimationFrame(this.frameId);

    const loop = () => {
      if (!this.mjModel || !this.mjData) {
        this.frameId = requestAnimationFrame(loop);
        return;
      }

      this.dragStateManager.update();
      if (this.draggedBodyId() !== null) this.mjData.xfrc_applied.fill(0);
      if (this.dragStateManager.active && this.dragStateManager.physicsObject) {
        this.applyDragForce();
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
        if (
          this.behaviorTreeRunner.isRunning ||
          this.sequenceAnimator.running ||
          this.motionController.isMoving ||
          this.gripperController.isActive ||
          this.waitController.isWaiting
        ) {
          const actionDelta = (1 / 60) * this.speedMultiplier;
          if (this.sequenceAnimator.running) {
            this.sequenceAnimator.update(
              actionDelta,
              this.ikSys.target,
              this.mjData,
              this.gripperActuatorId,
              this.ikSys,
            );
          }
          if (this.motionController.isMoving) {
            this.motionController.update(actionDelta, this.mjData);
          }
          if (this.gripperController.isActive) {
            this.gripperController.update(actionDelta, this.mjData, this.gripperActuatorId);
          }
          if (this.waitController.isWaiting) this.waitController.update(actionDelta);

          if (this.behaviorTreeRunner.isRunning) {
            try {
              const treeState = this.behaviorTreeRunner.tick(actionDelta);
              if (treeState === State.FAILED || treeState === State.SUCCEEDED) {
                // A terminal tree must not leave a parallel/abandoned action
                // continuing to command the robot in the background.
                this.motionController.cancel();
                this.gripperController.cancel();
                this.waitController.cancel();
                if (this.sequenceAnimator.running) this.sequenceAnimator.stop();
                this.cancelActiveBatch?.();
                this.cancelActiveBatch = null;
                this.pendingPickAndPlace = null;
                if (treeState === State.FAILED) {
                  this.lastExecutionError ??=
                    this.motionController.lastError ??
                    this.gripperController.lastError ??
                    "Behavior tree execution failed";
                  this.failActiveScenario(this.lastExecutionError);
                }
              }
            } catch (error) {
              this.lastExecutionError =
                error instanceof Error ? error.message : String(error);
              this.motionController.cancel();
              this.gripperController.cancel();
              this.waitController.cancel();
              this.sequenceAnimator.stop();
              this.cancelActiveBatch?.();
              this.cancelActiveBatch = null;
              this.pendingPickAndPlace = null;
              this.failActiveScenario(this.lastExecutionError);
              this.behaviorTreeRunner.reset();
              console.error("[BehaviorTree] Runtime error", error);
            }
          }
          this.setIkEnabled(false);
        } else {
          this.syncIkState();
          this.ikSys.update(this.mjModel, this.mjData);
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

  private draggedBodyId(): number | null {
    return this.dragStateManager.active && this.dragStateManager.physicsObject
      ? this.dragStateManager.physicsObject.userData.bodyID
      : null;
  }

  private applyDragForce() {
    if (!this.mjData) return;
    const bodyId = this.draggedBodyId()!;
    const force = new THREE.Vector3()
      .subVectors(
        this.dragStateManager.currentWorld,
        this.dragStateManager.worldHit,
      )
      .multiplyScalar(1.5);
    if (force.lengthSq() > 25) force.setLength(5.0);

    const bodyPos = new THREE.Vector3().fromArray(this.mjData.xpos, bodyId * 3);
    const leverArm = new THREE.Vector3().subVectors(
      this.dragStateManager.worldHit,
      bodyPos,
    );
    const torque = leverArm.cross(force);

    this.mjData.xfrc_applied.set(
      [force.x, force.y, force.z, torque.x, torque.y, torque.z],
      bodyId * 6,
    );
  }

  private syncIkState() {
    const shouldCalculate = this.userIkEnabled;
    const actionRunning =
      this.behaviorTreeRunner.isRunning ||
      this.sequenceAnimator.running ||
      this.motionController.isMoving;
    const shouldShowGizmo =
      this.userIkEnabled &&
      !this.gizmoAnim.active &&
      !actionRunning;

    this.ikSys.setCalculating(shouldCalculate);
    this.ikSys.setGizmoVisible(shouldShowGizmo);
    this.ikSys.setTargetVisible(shouldCalculate || actionRunning);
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
  getGroundTruthCubeDiagnostics() {
    if (!this.mjModel) {
      return { modelLoaded: false, bodyCount: 0, bodyNames: [], cubeBodyNames: [] };
    }
    const bodyNames: string[] = [];
    const cubeBodyNames: string[] = [];
    for (let bodyId = 0; bodyId < this.mjModel.nbody; bodyId++) {
      const name = getName(this.mjModel, this.mjModel.name_bodyadr[bodyId]);
      if (bodyNames.length < 40) bodyNames.push(name);
      if (isPickableObjectBodyName(name)) cubeBodyNames.push(name);
    }
    return {
      modelLoaded: true,
      bodyCount: this.mjModel.nbody,
      bodyNames,
      cubeBodyNames,
    };
  }

  /** Move an existing free-joint cube in the live MuJoCo scene. */
  setCubePosition(bodyId: number, position: { x: number; y: number; z: number }): boolean {
    if (!this.mjModel || !this.mjData || bodyId <= 0 || bodyId >= this.mjModel.nbody) return false;
    const name = getName(this.mjModel, this.mjModel.name_bodyadr[bodyId]);
    if (!isPickableObjectBodyName(name)) return false;
    const bodyJointAdr = (this.mjModel as unknown as { body_jntadr: Int32Array }).body_jntadr;
    const jointId = bodyJointAdr?.[bodyId] ?? -1;
    if (jointId < 0 || jointId >= this.mjModel.njnt) return false;
    const qposAdr = this.mjModel.jnt_qposadr[jointId];
    this.mjData.qpos[qposAdr] = position.x;
    this.mjData.qpos[qposAdr + 1] = position.y;
    this.mjData.qpos[qposAdr + 2] = position.z;
    this.mjData.qpos[qposAdr + 3] = 1;
    this.mjData.qpos[qposAdr + 4] = 0;
    this.mjData.qpos[qposAdr + 5] = 0;
    this.mjData.qpos[qposAdr + 6] = 0;
    // Clear linear and angular velocity so the next physics step does not
    // immediately carry the body away from its explicitly applied pose.
    const dofAdr = this.mjModel.jnt_dofadr[jointId];
    for (let index = 0; index < 6; index++) this.mjData.qvel[dofAdr + index] = 0;
    this.mujoco.mj_forward(this.mjModel, this.mjData);
    this.ikSys.syncToSite(this.mjData);
    return true;
  }

  /** Returns the currently compiled scene source, including demo object additions. */
  /** The editable source document excludes generated scene components. */
  getSceneXml(): string | null {
    return this.mjModel ? this.authoredSceneXml : null;
  }

  /** Full MJCF currently compiled by MuJoCo, including generated components. */
  getComposedSceneXml(): string | null {
    return this.mjModel ? this.composedSceneXml : null;
  }

  /** Snapshot the active scene variation inputs for experiment reproducibility. */
  getSceneCompositionSnapshot() {
    return {
      variationProfile: {
        ...this.sceneVariationProfile,
        spawnRegion: { ...this.sceneVariationProfile.spawnRegion, center: [...this.sceneVariationProfile.spawnRegion.center] as [number, number] },
        keepOutZones: this.sceneVariationProfile.keepOutZones.map(zone => ({ ...zone, center: [...zone.center] as [number, number] })),
      },
      seed: this.lastVariationSeed,
      cubeCount: this.getGroundTruthCubePositions().length,
      components: { ...this.sceneComponentToggles },
    };
  }
  /** Compile and install edited MJCF without destroying the active model on failure. */
  async applySceneXml(xml: string, onProgress?: (message: string) => void, variationProfile: SceneVariationProfile = this.sceneVariationProfile, componentToggles: SceneComponentToggles = this.sceneComponentToggles, sceneDefinition: SceneDefinition | null = this.sceneDefinition): Promise<void> {
    if (!this.mjModel || !this.mjData) throw new Error("No active simulation to replace");
    if (this.behaviorTreeRunner.isRunning || this.sequenceAnimator.running || this.motionController.isMoving || this.gripperController.isActive || this.waitController.isWaiting) throw new Error("Stop the active workflow before applying a scene");
    const loader = new RobotLoader(this.mujoco);
    let nextModel: MujocoModel | null = null, nextData: MujocoData | null = null;
    const loadedScene = await loader.load(
      this.activeRobotId,
      "scene.xml",
      onProgress,
      stripGeneratedSceneComponents(xml),
    );
    const robotModelXml = this.mujoco.FS.readFile("/working/scene.xml", { encoding: "utf8" }) as string;
    const assembly = assembleSimulation({
      robotModelXml,
      scenePreset: this.activeScenePreset,
      variation: variationProfile,
      components: componentToggles,
      seed: variationProfile.seed,
      sceneDefinition: sceneDefinition ?? undefined,
    });
    this.mujoco.FS.writeFile("/working/scene.xml", assembly.mjcf);
    const nextComposedSceneXml = assembly.mjcf;
    try {
      onProgress?.("Compiling edited MJCF...");
      nextModel = this.mujoco.MjModel.from_xml_path("/working/scene.xml");
      nextData = new this.mujoco.MjData(nextModel);
      this.setInitialPoseFor(nextModel, nextData);
      this.mujoco.mj_forward(nextModel, nextData);
    } catch (error) {
      nextData?.delete(); nextModel?.delete();
      throw new Error(`MJCF compile failed: ${error instanceof Error ? error.message : String(error)}`);
    }
    const previousModel = this.mjModel, previousData = this.mjData;
    const previousIsStacking = this.isStacking;
    try {
      this.mjModel = nextModel; this.mjData = nextData;
      this.isStacking = this.activeScenePreset === "stacking-workcell";
      this.trayBodyId = -1; this.droppedCount = 0; this.graspCandidate = null;
      this.lastExecutionError = null; this.executionEvents = []; this.executionEventSequence = 0;
      this.workflowTargets = []; this.workflowMarkerIds = []; this.workflowTargetIndex = -1; this.currentWorkflowPlan = null;
      this.behaviorTreeRunner.reset(); this.sequenceAnimator.reset();
      this.motionController.cancel(); this.gripperController.cancel(); this.waitController.cancel();
      this.cancelActiveBatch?.(); this.cancelActiveBatch = null; this.pendingPickAndPlace = null;
      this.failActiveScenario("Scene replaced");
      for (let bodyId = 0; bodyId < nextModel.nbody; bodyId++) {
        const name = getName(nextModel, nextModel.name_bodyadr[bodyId]);
        if (name === "stack_base" || (!this.isStacking && name === "tray")) this.trayBodyId = bodyId;
      }
      this.traySurfaceOffset = getBodyTopSurfaceOffset(nextModel, this.trayBodyId);
      this.ikSys.gripperSiteId = -1; this.gripperActuatorId = -1;
      for (let i = 0; i < nextModel.nsite; i++) if (getName(nextModel, nextModel.name_siteadr[i]).includes("tcp")) { this.ikSys.gripperSiteId = i; break; }
      for (let i = 0; i < nextModel.nu; i++) if (getName(nextModel, nextModel.name_actuatoradr[i]).includes("gripper")) { this.gripperActuatorId = i; break; }
      this.renderSys.clearErMarkers();
      this.renderSys.initScene(nextModel);
      this.ikSys.init(nextModel, false); this.ikSys.syncToSite(nextData);
      this.ikSys.target.quaternion.setFromEuler(new THREE.Euler(Math.PI, 0, 0));
      this.ikSys.target.position.set(0, 0, 0.45);
      this.firstIkEnable = true; this.userIkEnabled = false;
      this.sequenceAnimator.init(nextModel, this.isStacking, addr => getName(nextModel!, addr), this.traySurfaceOffset);
      this.authoredSceneXml = stripGeneratedSceneComponents(loadedScene.authoredSceneXml);
      this.composedSceneXml = nextComposedSceneXml;
      this.sceneVariationProfile = variationProfile;
      this.sceneComponentToggles = { ...componentToggles };
      this.sceneDefinition = sceneDefinition;
      this.nextVariationSeed = variationProfile.seed + 1;
      this.lastVariationSeed = variationProfile.seed;
      previousData.delete(); previousModel.delete();
      onProgress?.("Scene applied successfully");
    } catch (error) {
      this.mjModel = previousModel; this.mjData = previousData;
      this.isStacking = previousIsStacking;
      nextData.delete(); nextModel.delete();
      throw new Error(`Unable to install compiled scene: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  getGroundTruthCubePositions(): Array<{
    bodyId: number;
    name: string;
    position: THREE.Vector3;
  }> {
    if (!this.mjModel || !this.mjData) return [];

    const cubes: Array<{ bodyId: number; name: string; position: THREE.Vector3 }> = [];
    for (let bodyId = 0; bodyId < this.mjModel.nbody; bodyId++) {
      const name = getName(this.mjModel, this.mjModel.name_bodyadr[bodyId]);
      if (!isPickableObjectBodyName(name)) continue;

      const offset = bodyId * 3;
      cubes.push({
        bodyId,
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
    targets: PickTargetSelection[],
    markerIds: number[],
    onFinished?: () => void,
    onFailed?: (reason: string) => void,
  ) {
    if (!this.mjData || targets.length === 0) {
      const reason = "Simulation is not initialized or no target positions were supplied";
      this.lastExecutionError = reason;
      try {
        onFailed?.(reason);
      } catch (error) {
        console.error("[PickAndPlace] Failure callback failed", error);
      }
      return;
    }
    // Do not let a second request replace the active animator/tree batch.
    if (
      this.behaviorTreeRunner.isRunning ||
      this.sequenceAnimator.running ||
      this.motionController.isMoving ||
      this.gripperController.isActive ||
      this.waitController.isWaiting
    ) {
      const reason = "A pick-and-place batch is already running";
      console.warn("[PickAndPlace] Ignoring request:", reason);
      try {
        onFailed?.(reason);
      } catch (error) {
        console.error("[PickAndPlace] Failure callback failed", error);
      }
      return;
    }

    if (this.trayBodyId < 0) {
      const reason = "No tray or stacking base was found in the MuJoCo scene";
      this.lastExecutionError = reason;
      try { onFailed?.(reason); }
      catch (error) { console.error("[PickAndPlace] Failure callback failed", error); }
      return;
    }

    this.lastExecutionError = null;
    this.lastExecutionAction = null;
    this.executionEvents = [];
    this.executionEventSequence = 0;
    this.activeScenarioCallbacks = { onFinished, onFailed };
    this.recordExecutionEvent({
      kind: "workflow",
      status: "started",
      message: `Pick-and-place started for ${targets.length} target(s)`,
      details: { targetCount: targets.length },
    });
    targets.forEach((target, index) => {
      this.recordExecutionEvent({
        kind: "target",
        status: "info",
        message: `Target ${index + 1} queued`,
        target: target.position,
        details: target.source === "ground-truth"
          ? { bodyId: target.bodyId, source: target.source }
          : { source: target.source },
      });
    });
    this.setWorkflowTargets(targets, markerIds);
    try {
      const definition = buildTargetLoopScenario(targets.length);
      this.behaviorTreeRunner.load(definition);
      if (!this.startBehaviorTree()) {
        const reason = this.lastExecutionError ?? "Unable to start pick-and-place scenario";
        this.failActiveScenario(reason);
      }
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      this.lastExecutionError = reason;
      this.failActiveScenario(reason);
    }
  }

  /** Supply the currently acquired targets to a target-aware workflow. */
  setWorkflowTargets(targets: PickTargetSelection[], markerIds: number[] = []): void {
    this.workflowTargets = targets.map(target => ({ ...target, position: { ...target.position } })) as PickTargetSelection[];
    this.workflowMarkerIds = targets.map((_, index) => markerIds[index] ?? -1);
    this.workflowTargetIndex = -1;
    this.workflowTargetLoopExhausted = false;
    this.workflowApproachHeight = Math.max(0.45, this.ikSys.target.position.z);
    this.currentWorkflowPlan = null;
  }

  setTargetAcquirer(acquirer: (provider: string) => Promise<{ targets: PickTargetSelection[]; markerIds?: number[] }>): void {
    this.targetAcquirer = acquirer;
  }

  private async acquireWorkflowTargets(provider: string): Promise<State> {
    try {
      if (!this.targetAcquirer) throw new Error("Target acquisition is not connected to the workspace");
      this.recordExecutionEvent({ kind: "target", status: "started", message: `Acquiring targets · ${provider}`, details: { provider } });
      const result = await this.targetAcquirer(provider);
      if (!result.targets.length) throw new Error("Target acquisition returned no objects");
      this.setWorkflowTargets(result.targets, result.markerIds ?? []);
      this.recordExecutionEvent({ kind: "target", status: "succeeded", message: `Acquired ${result.targets.length} target(s)`, details: { count: result.targets.length, provider } });
      return State.SUCCEEDED;
    } catch (error) {
      this.lastExecutionError = error instanceof Error ? error.message : String(error);
      this.recordExecutionEvent({ kind: "target", status: "failed", message: this.lastExecutionError, details: { provider } });
      return State.FAILED;
    }
  }

  private selectNextWorkflowTarget(): State {
    if (this.workflowTargetLoopExhausted) return State.SUCCEEDED;
    if (!this.mjData || this.trayBodyId < 0) {
      this.lastExecutionError = "Simulation or drop zone is not initialized";
      return State.FAILED;
    }
    this.workflowTargetIndex++;
    const target = this.workflowTargets[this.workflowTargetIndex];
    if (!target) {
      this.workflowTargetLoopExhausted = true;
      this.currentWorkflowPlan = null;
      this.recordExecutionEvent({ kind: "target", status: "info", message: "Target collection exhausted" });
      return State.SUCCEEDED;
    }
    this.mujoco.mj_forward(this.mjModel!, this.mjData);
    const offset = this.trayBodyId * 3;
    this.workflowTrayPosition.set(
      this.mjData.xpos[offset], this.mjData.xpos[offset + 1], this.mjData.xpos[offset + 2],
    );
    this.currentWorkflowPlan = resolvePickAndPlaceTargets(
      new THREE.Vector3(target.position.x, target.position.y, target.position.z),
      this.workflowTrayPosition,
      this.isStacking,
      this.droppedCount,
      true,
      this.workflowTrayPosition.z + this.traySurfaceOffset,
    );
    this.recordExecutionEvent({
      kind: "target",
      status: "started",
      message: `Processing target ${this.workflowTargetIndex + 1}/${this.workflowTargets.length}`,
      target: target.position,
      details: target.source === "ground-truth"
        ? { index: this.workflowTargetIndex, bodyId: target.bodyId, source: target.source }
        : { index: this.workflowTargetIndex, source: target.source },
    });
    return State.SUCCEEDED;
  }

  private moveToWorkflowTarget(stage: string, duration = 2, cylindrical = false): State | Promise<State> {
    const plan = this.currentWorkflowPlan;
    const target = this.workflowTargets[this.workflowTargetIndex];
    if (this.workflowTargetLoopExhausted) return State.SUCCEEDED;
    if (!plan || !target) {
      this.lastExecutionError = "SelectNextTarget must run before target-relative motion";
      return State.FAILED;
    }
    const points: Record<string, THREE.Vector3> = {
      approach: new THREE.Vector3(plan.cube.x, plan.cube.y, this.workflowApproachHeight),
      pregrasp: new THREE.Vector3(plan.cube.x, plan.cube.y, plan.cube.z + 0.2),
      grasp: new THREE.Vector3(plan.cube.x, plan.cube.y, plan.cube.z),
      lift: new THREE.Vector3(plan.cube.x, plan.cube.y, plan.cube.z + 0.2),
      transfer: new THREE.Vector3(plan.drop.x, plan.drop.y, plan.hoverZ),
      place: new THREE.Vector3(plan.drop.x, plan.drop.y, plan.dropZ),
      retreat: new THREE.Vector3(plan.drop.x, plan.drop.y, plan.hoverZ),
    };
    const pose = points[stage];
    if (!pose) {
      this.lastExecutionError = `Unknown target-relative motion stage: ${stage}`;
      return State.FAILED;
    }
    return this.trackExecutionAction(
      `Move to ${stage}`,
      () => this.motionController.moveToPose(
        pose,
        new THREE.Quaternion().setFromEuler(new THREE.Euler(Math.PI, 0, 0)),
        duration,
        this.mjData,
        { cylindrical },
      ),
      { x: pose.x, y: pose.y, z: pose.z },
      { targetIndex: this.workflowTargetIndex, stage },
    );
  }

  private currentWorkflowBodyId(): number | null {
    const target = this.workflowTargets[this.workflowTargetIndex];
    return target?.source === "ground-truth" ? target.bodyId : null;
  }

  private completeWorkflowTarget(): State {
    if (this.workflowTargetLoopExhausted) return State.SUCCEEDED;
    const target = this.workflowTargets[this.workflowTargetIndex];
    if (!target) return State.FAILED;
    const markerId = this.workflowMarkerIds[this.workflowTargetIndex] ?? -1;
    if (markerId >= 0) this.renderSys.removeMarkerById(markerId);
    this.droppedCount++;
    this.recordExecutionEvent({
      kind: "target",
      status: "succeeded",
      message: `Target ${this.workflowTargetIndex + 1} placed successfully`,
      target: target.position,
      details: this.currentWorkflowBodyId() === null
        ? { index: this.workflowTargetIndex, source: target.source }
        : { index: this.workflowTargetIndex, bodyId: this.currentWorkflowBodyId()! },
    });
    return State.SUCCEEDED;
  }

  /** Load an MDSL workflow for editor-driven execution. */
  loadBehaviorTree(definition: string): boolean {
    if (
      this.behaviorTreeRunner.isRunning ||
      this.sequenceAnimator.running ||
      this.motionController.isMoving ||
      this.gripperController.isActive ||
      this.waitController.isWaiting
    ) {
      return false;
    }

    try {
      this.behaviorTreeRunner.load(definition);
      this.lastExecutionError = null;
      return true;
    } catch (error) {
      this.lastExecutionError = error instanceof Error ? error.message : String(error);
      console.error("[BehaviorTree] Invalid workflow definition", error);
      return false;
    }
  }

  /** Start the currently loaded workflow. Actions advance in the simulation loop. */
  startBehaviorTree(): boolean {
    if (
      this.behaviorTreeRunner.isRunning ||
      this.sequenceAnimator.running ||
      this.motionController.isMoving ||
      this.gripperController.isActive ||
      this.waitController.isWaiting
    ) {
      return false;
    }

    try {
      this.lastExecutionError = null;
      const initialState = this.behaviorTreeRunner.tick(0);
      this.setIkEnabled(false);
      if (initialState === State.FAILED) {
        this.lastExecutionError ??= "The workflow's initial action failed";
        return false;
      }
      return this.behaviorTreeRunner.isRunning || initialState === State.SUCCEEDED;
    } catch (error) {
      this.lastExecutionError = error instanceof Error ? error.message : String(error);
      this.motionController.cancel();
      this.gripperController.cancel();
      this.sequenceAnimator.reset();
      this.behaviorTreeRunner.reset();
      console.error("[BehaviorTree] Failed to start workflow", error);
      return false;
    }
  }

  private trackExecutionAction(
    name: string,
    execute: () => State | Promise<State>,
    target?: { x: number; y: number; z: number },
    details?: Record<string, string | number | boolean | null>,
  ): State | Promise<State> {
    if (!this.lastExecutionAction || this.lastExecutionAction.status !== "running" ||
        this.lastExecutionAction.name !== name) {
      this.lastExecutionAction = {
        name,
        status: "running",
        target,
        startedAt: performance.now(),
      };
      this.recordExecutionEvent({
        kind: "action",
        status: "started",
        message: name,
        action: name,
        target,
        details,
      });
    }

    const recordTerminal = (result: State): State => {
      if (result === State.SUCCEEDED || result === State.FAILED) {
        const status = result === State.SUCCEEDED ? "succeeded" : "failed";
        const error = this.lastExecutionError ??
          this.motionController.lastError ??
          this.gripperController.lastError;
        this.lastExecutionAction = {
          ...this.lastExecutionAction!,
          status,
          finishedAt: performance.now(),
        };
        this.recordExecutionEvent({
          kind: name.includes("Grasp") || name.includes("Retained") ? "grasp" : "action",
          status,
          message: status === "failed" ? error ?? `${name} failed` : `${name} completed`,
          action: name,
          target,
          details: status === "failed" && error ? { ...details, error } : details,
        });
      }
      return result;
    };

    try {
      const result = execute();
      if (result instanceof Promise) {
        return result.then(recordTerminal, (error: unknown) => {
          const message = error instanceof Error ? error.message : String(error);
          this.lastExecutionError = message;
          this.recordExecutionEvent({
            kind: "action",
            status: "failed",
            message,
            action: name,
            target,
            details: { ...details, error: message },
          });
          if (this.lastExecutionAction?.name === name) {
            this.lastExecutionAction = {
              ...this.lastExecutionAction,
              status: "failed",
              finishedAt: performance.now(),
            };
          }
          return State.FAILED;
        });
      }
      return recordTerminal(result);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.lastExecutionError = message;
      this.recordExecutionEvent({
        kind: "action",
        status: "failed",
        message,
        action: name,
        target,
        details: { ...details, error: message },
      });
      if (this.lastExecutionAction?.name === name) {
        this.lastExecutionAction = {
          ...this.lastExecutionAction,
          status: "failed",
          finishedAt: performance.now(),
        };
      }
      return State.FAILED;
    }
  }

  /** Snapshot for the execution/diagnostics panel. */
  getExecutionSnapshot() {
    return {
      state: this.behaviorTreeRunner.state,
      isRunning: this.behaviorTreeRunner.isRunning,
      nodes: this.behaviorTreeRunner.getNodeDetails(),
      action: this.lastExecutionAction,
      events: [...this.executionEvents],
      legacyStep: this.sequenceAnimator.running
        ? {
            index: this.sequenceAnimator.step,
            name: this.sequenceAnimator.names[this.sequenceAnimator.step] ?? "Unknown step",
          }
        : null,
      motionActive: this.motionController.isMoving,
      gripperActive: this.gripperController.isActive,
      waitActive: this.waitController.isWaiting,
      error: this.lastExecutionError ??
        this.motionController.lastError ??
        this.gripperController.lastError,
    };
  }

  /** Cancel the active workflow and any asynchronous robot actions. */
  stopBehaviorTree(): void {
    this.sequenceAnimator.reset();
    this.motionController.cancel();
    this.gripperController.cancel();
    this.waitController.cancel();
    this.failActiveScenario("Workflow cancelled");
    this.cancelActiveBatch?.();
    this.cancelActiveBatch = null;
    this.pendingPickAndPlace = null;
    this.behaviorTreeRunner.reset();
    this.syncIkState();
  }

  /** Live ground-truth lookup for a previously identified cube body. */
  getTrackedCubePosition(bodyId: number): {
    bodyId: number;
    name: string;
    position: THREE.Vector3;
  } | null {
    if (!this.mjModel || !this.mjData || bodyId <= 0 || bodyId >= this.mjModel.nbody) return null;
    const name = getName(this.mjModel, this.mjModel.name_bodyadr[bodyId]);
    if (!isPickableObjectBodyName(name)) return null;
    const offset = bodyId * 3;
    return {
      bodyId,
      name,
      position: new THREE.Vector3(
        this.mjData.xpos[offset],
        this.mjData.xpos[offset + 1],
        this.mjData.xpos[offset + 2],
      ),
    };
  }

  /** Snapshot the already-resolved object immediately before closing the gripper. */
  private beginGraspVerification(bodyId: number): State {
    const tracked = this.getTrackedCubePosition(bodyId);
    if (!tracked) {
      this.graspCandidate = null;
      this.lastExecutionError = `Tracked cube body ${bodyId} is unavailable`;
      return State.FAILED;
    }
    this.graspCandidate = { bodyId, initialPosition: tracked.position.clone() };
    return State.SUCCEEDED;
  }

  /** Verify lift of the exact body selected at task creation; never re-search. */
  private verifyGrasp(
    bodyId: number,
    minimumLift = 0.015,
    maximumHorizontalDrift = 0.1,
  ): State {
    if (!this.graspCandidate || this.graspCandidate.bodyId !== bodyId) {
      this.lastExecutionError = `Grasp verification identity mismatch for cube body ${bodyId}`;
      return State.FAILED;
    }
    const tracked = this.getTrackedCubePosition(bodyId);
    if (!tracked) {
      this.lastExecutionError = `Tracked cube body ${bodyId} disappeared from the active model`;
      return State.FAILED;
    }
    const initial = this.graspCandidate.initialPosition;
    const lift = tracked.position.z - initial.z;
    const horizontalDrift = Math.hypot(
      tracked.position.x - initial.x,
      tracked.position.y - initial.y,
    );
    if (lift < minimumLift || horizontalDrift > maximumHorizontalDrift) {
      this.lastExecutionError =
        `Grasp verification failed for ${tracked.name} (body ${bodyId}): lift ${lift.toFixed(3)} m, XY drift ${horizontalDrift.toFixed(3)} m`;
      console.warn("[PickAndPlace] Grasp verification failed", {
        bodyId, lift, horizontalDrift, minimumLift, maximumHorizontalDrift,
      });
      return State.FAILED;
    }
    console.debug("[PickAndPlace] Grasp verified", {
      bodyId, name: tracked.name, lift, horizontalDrift,
    });
    return State.SUCCEEDED;
  }

  /** Re-check the same body after transfer to detect an object that slipped. */
  private verifyObjectRetained(bodyId: number, minimumLift = 0.015): State {
    if (!this.graspCandidate || this.graspCandidate.bodyId !== bodyId) {
      this.lastExecutionError = `Retention check identity mismatch for cube body ${bodyId}`;
      return State.FAILED;
    }
    const tracked = this.getTrackedCubePosition(bodyId);
    if (!tracked) {
      this.lastExecutionError = `Tracked cube body ${bodyId} is unavailable during transfer`;
      return State.FAILED;
    }
    const lift = tracked.position.z - this.graspCandidate.initialPosition.z;
    if (lift < minimumLift) {
      this.lastExecutionError =
        `Object ${tracked.name} (body ${bodyId}) was lost during transfer; current position: [${tracked.position.toArray().map((v) => v.toFixed(3)).join(", ")}]`;
      console.warn("[PickAndPlace] Tracked object slipped during transfer", {
        bodyId, position: tracked.position.toArray(), lift,
      });
      this.graspCandidate = null;
      return State.FAILED;
    }
    this.graspCandidate = null;
    return State.SUCCEEDED;
  }

  private failActiveScenario(reason: string): void {
    const callbacks = this.activeScenarioCallbacks;
    if (callbacks || reason !== "Workflow cancelled") {
      this.recordExecutionEvent({
        kind: "workflow",
        status: reason === "Workflow cancelled" ? "cancelled" : "failed",
        message: reason,
      });
    }
    this.activeScenarioCallbacks = null;
    try { callbacks?.onFailed?.(reason); }
    catch (error) { console.error("[PickAndPlace] Failure callback failed", error); }
  }

  private pendingPickAndPlace: {
    positions: THREE.Vector3[];
    markerIds: number[];
    onFinished?: () => void;
    onFailed?: (reason: string) => void;
  } | null = null;
  private cancelActiveBatch: (() => void) | null = null;

  private executeLegacyPickAndPlaceBatch(): Promise<State> {
    const batch = this.pendingPickAndPlace;
    if (!batch || !this.mjData) return Promise.resolve(State.FAILED);

    this.pendingPickAndPlace = null;
    return new Promise<State>((resolve) => {
      let settled = false;
      const finish = (state: State) => {
        if (settled) return;
        settled = true;
        this.cancelActiveBatch = null;
        resolve(state);
      };

      this.cancelActiveBatch = () => finish(State.FAILED);
      this.sequenceAnimator.start(
        this.ikSys.target,
        this.mjData!,
        this.ikSys,
        { positions: batch.positions, markerIds: batch.markerIds },
        (markerId) => this.renderSys.removeMarkerById(markerId),
        () => {
          finish(State.SUCCEEDED);
          try {
            batch.onFinished?.();
          } catch (error) {
            console.error("[PickAndPlace] Completion callback failed", error);
          }
        },
        (reason) => {
          this.lastExecutionError = reason;
          console.error("[PickAndPlace] Sequence failed", reason);
          finish(State.FAILED);
          try {
            batch.onFailed?.(reason);
          } catch (error) {
            console.error("[PickAndPlace] Failure callback failed", error);
          }
        },
        (step, name, target) => {
          console.debug("[PickAndPlace] Step started", {
            step,
            name,
            target: target.toArray().map((value) => Number(value.toFixed(4))),
          });
        },
      );

      if (!this.sequenceAnimator.running) finish(State.FAILED);
    });
  }

  reset() {
    if (!this.mjModel || !this.mjData) return;
    this.renderSys.clearErMarkers();
    this.lastExecutionError = null;
    this.gizmoAnim.active = false;
    this.sequenceAnimator.reset();
    this.motionController.cancel();
    this.gripperController.cancel();
    this.waitController.cancel();
    this.failActiveScenario("Simulation reset");
    this.droppedCount = 0;
    this.graspCandidate = null;
    this.cancelActiveBatch?.();
    this.cancelActiveBatch = null;
    this.behaviorTreeRunner.reset();
    this.pendingPickAndPlace = null;
    this.mujoco.mj_resetData(this.mjModel, this.mjData);
    this.setInitialPose();
    this.randomizeCubes();
    this.mujoco.mj_forward(this.mjModel, this.mjData);
    this.ikSys.syncToSite(this.mjData);

    this.ikSys.target.quaternion.setFromEuler(new THREE.Euler(Math.PI, 0, 0));
    this.ikSys.target.position.set(0, 0, 0.45);
    this.firstIkEnable = true;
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
      if (this.firstIkEnable) {
        this.ikSys.target.quaternion.setFromEuler(
          new THREE.Euler(Math.PI, 0, 0),
        );
        this.ikSys.target.position.set(0, 0, 0.45);
        this.firstIkEnable = false;
      } else {
        this.ikSys.syncToSite(this.mjData);
      }
    }
  }

  setSpeedMultiplier(speed: number) {
    this.speedMultiplier = speed;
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
    this.sequenceAnimator.reset();
    this.motionController.cancel();
    this.gripperController.cancel();
    this.waitController.cancel();
    this.failActiveScenario("Simulation disposed");
    this.cancelActiveBatch?.();
    this.cancelActiveBatch = null;
    this.pendingPickAndPlace = null;
    this.behaviorTreeRunner.reset();
    this.dragStateManager.dispose();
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
