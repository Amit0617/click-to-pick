/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import * as THREE from "three";
import { TransformControls } from "three/examples/jsm/controls/TransformControls.js";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { calculateAnalyticalIK } from "./FrankaAnalyticalIK";
import { ROBOT_CONFIGS, RobotSpec } from "./robots";
import { MujocoData, MujocoModel, MujocoModule } from "./types";
import { DampedLeastSquaresIK } from "./DampedLeastSquaresIK";
import { MuJoCoKinematics, resolveMuJoCoJoints } from "./MuJoCoKinematics";
import { getName } from "./utils/StringUtils";

function squaredDistance(arr1: number[], arr2: number[]) {
  let sum = 0;
  for (let i = 0; i < Math.min(arr1.length, arr2.length); i++) {
    sum += (arr1[i] - arr2[i]) ** 2;
  }
  return sum;
}

export type IkSolverType = "analytical" | "pyroki" | "dls";

export interface IkSolveStats {
  method: "analytical" | "pyroki" | "dls";
  timeMs: number;
  robotId?: string;
}

/**
 * IkSystem
 * Handles Inverse Kinematics calculations using either the Franka 7-DOF analytical solver,
 * the local MuJoCo damped least-squares (DLS) solver, or the PyRoKi (JAX-based differentiable optimization)
 * FastAPI backend for arbitrary robots (Franka, UR5e).
 */
export class IkSystem {
  target: THREE.Group;
  control: TransformControls;

  calculating = false;
  gripperSiteId!: number | null;

  currentRobotId!: string;
  currentSpec!: RobotSpec;
  dof!: number;

  solverType!: IkSolverType;
  lastSolveStats: IkSolveStats | null = null;
  onSolveCallback: ((stats: IkSolveStats) => void) | null = null;

  private isAsyncSolving = false;
  private lastRequestedTarget: {
    position: THREE.Vector3;
    quaternion: THREE.Quaternion;
  } | null = null;
  private qNeutral!: number[];
  private kinematics: MuJoCoKinematics | null = null;
  private dlsSolver: DampedLeastSquaresIK | null = null;
  private lastSuccessfulDls: { joints: number[]; targetPosition: THREE.Vector3 } | null = null;

  // Joint 7 parameters for redundancy resolution in Franka analytical solver
  private readonly q7Min = -2.8973;
  private readonly q7Max = 2.8973;
  private readonly q7Step = 0.1;

  constructor(
    private readonly mujoco: MujocoModule,
    camera: THREE.Camera,
    domElement: HTMLElement,
    orbitControls: OrbitControls,
    initialRobot: RobotSpec,
  ) {
    this.gripperSiteId = null;
    this.solverType = initialRobot.defaultSolver;
    this.setRobot(initialRobot.id);

    this.target = new THREE.Group();
    this.target.name = "IK Target";

    // Visual aid for target
    const axes = new THREE.AxesHelper(0.2);
    this.target.add(axes);

    this.control = new TransformControls(camera, domElement);
    this.control.addEventListener("dragging-changed", (event) => {
      const e = event as unknown as { value: boolean };
      orbitControls.enabled = !e.value;
    });
    this.control.attach(this.target);
  }

  setRobot(robotId: string) {
    this.kinematics?.dispose();
    this.kinematics = null;
    this.dlsSolver = null;
    this.lastSuccessfulDls = null;
    this.currentRobotId = robotId;
    this.currentSpec = ROBOT_CONFIGS[robotId] || ROBOT_CONFIGS.franka_panda;
    this.dof = this.currentSpec.dof;
    this.qNeutral = [...this.currentSpec.homeJoints];
    this.lastRequestedTarget = null;
    this.gripperSiteId = null;

    if (!this.currentSpec.availableSolvers.includes(this.solverType)) {
      this.solverType = this.currentSpec.defaultSolver;
    }
  }

  /**
   * Applies joint configuration to the robot controls.
   * Uses MuJoCo actuator IDs resolved by joint name when available,
   * falling back to sequential indexing if kinematics is uninitialized.
   */
  applyJointSolution(solution: readonly number[], data: MujocoData): void {
    if (this.kinematics) {
      this.kinematics.applyControls(solution, data);
      return;
    }
    for (let i = 0; i < Math.min(solution.length, this.dof); i++) {
      data.ctrl[i] = solution[i];
    }
  }

  /**
   * Reads the current arm joint angles from MuJoCo data.
   * Uses resolved joint addresses when available.
   */
  getCurrentJoints(data: MujocoData): number[] {
    return (
      this.kinematics?.captureReference() ??
      Array.from({ length: this.dof }, (_, i) => data.qpos[i])
    );
  }

  setSolverType(type: IkSolverType) {
    if (this.currentSpec.availableSolvers.includes(type)) {
      this.solverType = type;
      this.lastRequestedTarget = null;
    }
  }

  init(mjModel: MujocoModel, mjData?: MujocoData) {
    this.kinematics?.dispose();
    this.kinematics = null;
    this.dlsSolver = null;
    this.lastSuccessfulDls = null;
    if (!mjData || this.gripperSiteId === null) return;
    try {
      const joints = resolveMuJoCoJoints(
        mjModel,
        (address) => getName(mjModel, address),
        this.currentSpec.jointNames,
      );
      this.kinematics = new MuJoCoKinematics(
        this.mujoco,
        mjModel,
        mjData,
        this.gripperSiteId,
        joints,
      );
      this.dlsSolver = new DampedLeastSquaresIK(this.kinematics, {
        lowerLimits: this.kinematics.lowerLimits,
        upperLimits: this.kinematics.upperLimits,
        maxIterations: 80,
        positionTolerance: 0.001,
        rotationTolerance: 0.01,
      });
      console.info(
        "[IK System] Initialized kinematics & DLS for",
        this.currentRobotId,
        joints,
      );
    } catch (error) {
      console.error(
        "[IK System] Failed to initialize MuJoCo joint mapping:",
        error,
      );
    }
  }

  syncToSite(mjData: MujocoData) {
    if (this.gripperSiteId === null) return;
    // Get site position and rotation from MuJoCo
    const sitePos = mjData.site_xpos.subarray(
      this.gripperSiteId * 3,
      this.gripperSiteId * 3 + 3,
    );
    const siteMat = mjData.site_xmat.subarray(
      this.gripperSiteId * 9,
      this.gripperSiteId * 9 + 9,
    );

    this.target.position.set(sitePos[0], sitePos[1], sitePos[2]);

    const m = new THREE.Matrix4().set(
      siteMat[0],
      siteMat[1],
      siteMat[2],
      0,
      siteMat[3],
      siteMat[4],
      siteMat[5],
      0,
      siteMat[6],
      siteMat[7],
      siteMat[8],
      0,
      0,
      0,
      0,
      1,
    );
    this.target.quaternion.setFromRotationMatrix(m);
  }

  /**
   * Solves IK using analytical geometric formula (Franka Panda only).
   */
  solveAnalytical(
    pos: THREE.Vector3,
    quat: THREE.Quaternion,
    currentQ: number[],
  ): number[] | null {
    if (this.currentRobotId !== "franka_panda") {
      console.warn(
        `[Analytical IK] Analytical closed-form solver is only available for Franka Panda 7-DOF. Using PyRoKi for ${this.currentSpec.name}.`,
      );
      return null;
    }

    const t0 = performance.now();
    // Construct matrix without mutating this.target in the scene
    const transform = new THREE.Matrix4().compose(
      pos,
      quat,
      new THREE.Vector3(1, 1, 1),
    );

    const euler = new THREE.Euler().setFromQuaternion(quat);
    const eulerDeg = [
      ((euler.x * 180) / Math.PI).toFixed(1),
      ((euler.y * 180) / Math.PI).toFixed(1),
      ((euler.z * 180) / Math.PI).toFixed(1),
    ];

    console.log(
      `%c[Analytical IK] Solving target`,
      "color: #3b82f6; font-weight: bold;",
      {
        position: [
          Number(pos.x.toFixed(4)),
          Number(pos.y.toFixed(4)),
          Number(pos.z.toFixed(4)),
        ],
        quaternion: [
          Number(quat.x.toFixed(4)),
          Number(quat.y.toFixed(4)),
          Number(quat.z.toFixed(4)),
          Number(quat.w.toFixed(4)),
        ],
        eulerDeg: `[${eulerDeg.join(", ")}]°`,
        currentJoints: currentQ.map((q) => Number(q.toFixed(3))),
      },
    );

    // --- Redundancy Resolution Strategy ---
    // 1. Try solution with current q7 (fastest, keeps continuity)
    // 2. If valid, refine locally.
    // 3. If not, scan full range.

    // Weights for cost function:
    // Minimize (Distance to Current Joints) + (Distance to Neutral Joints)
    const alpha = 1.0; // Continuity weight
    const beta = 0.05; // Neutrality weight

    let bestSolution: number[] | null = null;
    let minCost = Infinity;
    let evaluatedCount = 0;

    const processCandidateQ7 = (q7: number) => {
      const solutions = calculateAnalyticalIK(transform, q7);
      for (const sol of solutions) {
        evaluatedCount++;
        const distCurrent = squaredDistance(sol, currentQ);
        const distNeutral = squaredDistance(sol, this.qNeutral);
        const cost = alpha * distCurrent + beta * distNeutral;

        if (cost < minCost) {
          minCost = cost;
          bestSolution = sol;
        }
      }
    };

    // 1. Try current q7
    const currentQ7 = currentQ[6];
    processCandidateQ7(currentQ7);

    // 2. If no solution or to optimize, scan nearby
    // Simple optimization: Scan range around currentQ7
    const searchRange = 0.5;
    for (
      let q7 = Math.max(this.q7Min, currentQ7 - searchRange);
      q7 <= Math.min(this.q7Max, currentQ7 + searchRange);
      q7 += this.q7Step
    ) {
      processCandidateQ7(q7);
    }

    // 3. Fallback: If still no solution, scan entire range (global search)
    if (!bestSolution) {
      for (let q7 = this.q7Min; q7 <= this.q7Max; q7 += this.q7Step * 2) {
        processCandidateQ7(q7);
      }
    }

    const elapsed = performance.now() - t0;
    this.lastSolveStats = {
      method: "analytical",
      timeMs: elapsed,
      robotId: this.currentRobotId,
    };
    this.onSolveCallback?.(this.lastSolveStats);

    if (bestSolution) {
      const degs = (bestSolution as number[]).map(
        (r) => ((r * 180) / Math.PI).toFixed(1) + "°",
      );
      console.log(
        `%c[Analytical IK] SUCCESS (${elapsed.toFixed(2)}ms, ${evaluatedCount} candidates evaluated)`,
        "color: #10b981; font-weight: bold;",
        {
          jointsRad: (bestSolution as number[]).map((r) =>
            Number(r.toFixed(4)),
          ),
          jointsDeg: degs,
        },
      );
    } else {
      console.warn(
        `%c[Analytical IK] FAILED (${elapsed.toFixed(2)}ms): Target out of physical reach or violates joint limits.`,
        "color: #ef4444; font-weight: bold;",
        {
          targetPosition: [
            Number(pos.x.toFixed(4)),
            Number(pos.y.toFixed(4)),
            Number(pos.z.toFixed(4)),
          ],
          distFromBase:
            Math.sqrt(pos.x * pos.x + pos.y * pos.y + pos.z * pos.z).toFixed(
              3,
            ) + "m (Max reach ~0.855m)",
        },
      );
    }

    return bestSolution;
  }

  /**
   * Generate robot-specific full-pose IK seeds.
   *
   * UR5e: aim the shoulder toward the target azimuth, then explore elbow/wrist
   * branches. Panda: perturb its redundant shoulder/elbow joints.
   * A previous solution is only reused for a spatially nearby target.
   */
  private createDlsFallbackSeeds(
    targetPosition: THREE.Vector3,
    currentQ: number[],
  ): Array<{ label: string; joints: number[] }> {
    const seeds: Array<{ label: string; joints: number[] }> = [];
    const seen: number[][] = [];
    const rejectedSeeds: Array<{ label: string; reason: string }> = [];
    const seedLimitTolerance = 0.01; // rad; absorb tiny simulator limit overshoots
    const add = (label: string, joints: number[]) => {
      if (joints.length !== currentQ.length) {
        rejectedSeeds.push({ label, reason: `joint-count ${joints.length} != ${currentQ.length}` });
        return;
      }

      // Project only tiny numerical/integration overshoots back onto the
      // legal boundary. Never silently rescue a materially invalid posture.
      const boundedJoints = [...joints];
      const clamped: Array<{ joint: number; from: number; to: number }> = [];
      for (let i = 0; i < boundedJoints.length; i++) {
        const q = boundedJoints[i];
        const lower = this.kinematics?.lowerLimits[i] ?? -Infinity;
        const upper = this.kinematics?.upperLimits[i] ?? Infinity;
        if (!Number.isFinite(q)) {
          rejectedSeeds.push({ label, reason: `joint[${i}] non-finite: ${q}` });
          return;
        }
        if (q < lower - seedLimitTolerance || q > upper + seedLimitTolerance) {
          rejectedSeeds.push({
            label,
            reason: `joint[${i}]=${q.toFixed(5)} outside [${lower.toFixed(5)}, ${upper.toFixed(5)}]`,
          });
          return;
        }
        const bounded = Math.max(lower, Math.min(upper, q));
        if (bounded !== q) clamped.push({ joint: i, from: q, to: bounded });
        boundedJoints[i] = bounded;
      }

      if (seen.some((q) => squaredDistance(q, boundedJoints) < 1e-8)) {
        rejectedSeeds.push({ label, reason: "duplicate configuration after limit projection" });
        return;
      }
      seen.push([...boundedJoints]);
      seeds.push({ label, joints: boundedJoints });
      if (clamped.length) {
        console.debug("[DLS IK] Projected seed onto joint limits", { seed: label, clamped });
      }
    };

    if (this.currentRobotId === "ur5e") {
      // Menagerie UR5e base is world-aligned. Joint 0 is the shoulder-pan
      // azimuth; try equivalent angles that respect its actual joint limits.
      const azimuth = Math.atan2(targetPosition.y, targetPosition.x);
      const lower = this.kinematics?.lowerLimits[0] ?? -2 * Math.PI;
      const upper = this.kinematics?.upperLimits[0] ?? 2 * Math.PI;
      const equivalents = [azimuth, azimuth + 2 * Math.PI, azimuth - 2 * Math.PI]
        .filter((q) => q >= lower && q <= upper)
        .sort((a, b) => Math.abs(a - currentQ[0]) - Math.abs(b - currentQ[0]));
      for (const [index, shoulder] of equivalents.entries()) {
        const seed = [...currentQ];
        seed[0] = shoulder;
        add(index === 0 ? "target-facing-shoulder" : `target-facing-shoulder-${index + 1}`, seed);
      }

      // Try continuity only after attempting the target-facing shoulder seed.
      add("current", currentQ);

      // A nearby successful configuration is a useful third basin to try.
      if (
        this.lastSuccessfulDls &&
        this.lastSuccessfulDls.targetPosition.distanceTo(targetPosition) < 0.2
      ) {
        add("nearby-last-successful", this.lastSuccessfulDls.joints);
      }

      // Explore the two common elbow branches and alternate wrist posture.
      for (const delta of [1.0, -1.0, 1.8, -1.8]) {
        const seed = [...currentQ];
        seed[2] += delta;
        add(`elbow-branch-${delta > 0 ? "positive" : "negative"}-${Math.abs(delta)}`, seed);
      }
      for (const delta of [1.2, -1.2]) {
        const seed = [...currentQ];
        seed[3] += delta;
        add(`wrist-1-${delta > 0 ? "positive" : "negative"}`, seed);
      }
    } else {
      // Panda retains current-configuration-first behavior.
      add("current", currentQ);
      if (
        this.lastSuccessfulDls &&
        this.lastSuccessfulDls.targetPosition.distanceTo(targetPosition) < 0.2
      ) {
        add("nearby-last-successful", this.lastSuccessfulDls.joints);
      }
      add("home", this.currentSpec.homeJoints.slice(0, this.dof));
      const perturb = (label: string, changes: Array<[number, number]>) => {
        const seed = [...currentQ];
        for (const [index, delta] of changes) {
          if (index < seed.length) seed[index] += delta;
        }
        add(label, seed);
      };
      // Panda's extra DOF makes posture perturbations useful without
      // requiring a particular shoulder azimuth branch.
      for (const delta of [0.8, -0.8, 1.5, -1.5]) {
        perturb(`shoulder-${delta > 0 ? "positive" : "negative"}-${Math.abs(delta)}`, [[0, delta]]);
        perturb(`elbow-${delta > 0 ? "positive" : "negative"}-${Math.abs(delta)}`, [[3, delta]]);
      }
      perturb("shoulder-elbow-positive", [[0, 0.7], [3, 0.55]]);
      perturb("shoulder-elbow-negative", [[0, -0.7], [3, -0.55]]);
      perturb("redundant-joint-positive", [[6, 1.0]]);
      perturb("redundant-joint-negative", [[6, -1.0]]);
    }
    if (this.currentRobotId === "franka_panda" && seeds.length <= 1) {
      console.warn("[DLS IK] Panda seed generation collapsed", {
        acceptedSeeds: seeds.map((seed) => seed.label),
        rejectedSeeds,
        currentQ: currentQ.map((q) => Number(q.toFixed(5))),
        lowerLimits: this.kinematics?.lowerLimits,
        upperLimits: this.kinematics?.upperLimits,
        lastSuccessfulTargetDistance: this.lastSuccessfulDls
          ? Number(this.lastSuccessfulDls.targetPosition.distanceTo(targetPosition).toFixed(5))
          : null,
      });
    }
    return seeds;
  }

  /** Full-pose IK with robot-specific deterministic seed strategies. */
  solveDls(
    pos: THREE.Vector3,
    quat: THREE.Quaternion,
    currentQ: number[],
  ): number[] | null {
    if (!this.dlsSolver || !this.kinematics) return null;
    const start = performance.now();
    const target = { position: pos.clone(), quaternion: quat.clone().normalize() };
    const seeds = this.createDlsFallbackSeeds(pos, currentQ);
    const attempts: Array<{
      seed: string;
      converged: boolean;
      iterations: number;
      positionError: number;
      rotationError: number;
    }> = [];

    let best: ReturnType<DampedLeastSquaresIK["solve"]> | null = null;
    let selectedSeed = "";
    let bestScore = Infinity;

    // UR5e: target-facing shoulder first; first full-pose success wins.
    // Panda: preserve continuity whenever the live posture already solves the
    // target. Only explore redundant configurations when the current posture
    // fails, then choose the successful fallback closest to current joints.
    let pandaCurrentAttempted = false;
    for (const seed of seeds) {
      if (this.currentRobotId === "franka_panda" && seed.label !== "current" &&
          !pandaCurrentAttempted) {
        // Defensive: if current was filtered/deduplicated, don't skip fallback.
        pandaCurrentAttempted = true;
      }

      const result = this.dlsSolver.solve(target, seed.joints);
      attempts.push({
        seed: seed.label,
        converged: result.converged,
        iterations: result.iterations,
        positionError: result.positionError,
        rotationError: result.rotationError,
      });
      if (!result.converged) {
        if (this.currentRobotId === "franka_panda" && seed.label === "current") {
          pandaCurrentAttempted = true;
        }
        continue;
      }

      if (this.currentRobotId === "ur5e" ||
          (this.currentRobotId === "franka_panda" && seed.label === "current")) {
        best = result;
        selectedSeed = seed.label;
        break;
      }

      const score = squaredDistance(result.joints, currentQ);
      if (score < bestScore) {
        best = result;
        selectedSeed = seed.label;
        bestScore = score;
      }
    }

    this.lastSolveStats = {
      method: "dls",
      timeMs: performance.now() - start,
      robotId: this.currentRobotId,
    };
    this.onSolveCallback?.(this.lastSolveStats);

    if (!best) {
      console.debug("[DLS IK] Full-pose target not reached", {
        robot: this.currentRobotId,
        target: [pos.x, pos.y, pos.z],
        attempts,
      });
      return null;
    }

    this.lastSuccessfulDls = {
      joints: [...best.joints],
      targetPosition: pos.clone(),
    };
    if (attempts.length > 1) {
      console.info("[DLS IK] Full-pose solution found using robot-specific seed", {
        robot: this.currentRobotId,
        selected: selectedSeed,
        attempts,
      });
    }
    return best.joints;
  }

  private fallbackSolve(
    pos: THREE.Vector3,
    quat: THREE.Quaternion,
    currentQ: number[],
  ): number[] | null {
    if (this.currentSpec.availableSolvers.includes("analytical")) {
      console.warn(
        "%c[PyRoKi IK] Falling back to Analytical solver",
        "color: #f59e0b; font-weight: bold;",
      );
      return this.solveAnalytical(pos, quat, currentQ);
    }
    if (this.currentSpec.availableSolvers.includes("dls")) {
      console.warn(
        "%c[PyRoKi IK] Falling back to DLS solver",
        "color: #f59e0b; font-weight: bold;",
      );
      return this.solveDls(pos, quat, currentQ);
    }
    return null;
  }

  /**
   * Solves IK using PyRoKi FastAPI backend with generalized robot morphology support.
   */
  async solvePyroki(
    pos: THREE.Vector3,
    quat: THREE.Quaternion,
    currentQ: number[],
  ): Promise<number[] | null> {
    const t0 = performance.now();
    console.log(
      `%c[PyRoKi IK] Dispatching request to JAX solver`,
      "color: #8b5cf6; font-weight: bold;",
      {
        position: [
          Number(pos.x.toFixed(4)),
          Number(pos.y.toFixed(4)),
          Number(pos.z.toFixed(4)),
        ],
        quaternion: [
          Number(quat.x.toFixed(4)),
          Number(quat.y.toFixed(4)),
          Number(quat.z.toFixed(4)),
          Number(quat.w.toFixed(4)),
        ],
      },
    );

    try {
      const res = await fetch("/api/ik/solve", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          robot_id: this.currentSpec.pyrokiRobotId,
          position: [pos.x, pos.y, pos.z],
          quaternion: [quat.x, quat.y, quat.z, quat.w],
          current_joints: currentQ.slice(0, this.dof),
        }),
      });

      if (!res.ok) {
        console.warn(
          `%c[PyRoKi IK] HTTP ${res.status} error, checking available fallbacks...`,
          "color: #f59e0b; font-weight: bold;",
        );
        return this.fallbackSolve(pos, quat, currentQ);
      }

      const data = await res.json();
      const totalElapsed = performance.now() - t0;

      if (data.success && Array.isArray(data.joints)) {
        const elapsed = data.computation_time_ms || totalElapsed;
        this.lastSolveStats = {
          method: "pyroki",
          timeMs: elapsed,
          robotId: this.currentRobotId,
        };
        this.onSolveCallback?.(this.lastSolveStats);
        const posErrStr =
          data.pos_error_m != null
            ? `${(data.pos_error_m * 1000).toFixed(2)}mm`
            : "verified";
        const rotErrStr =
          data.rot_error_rad != null
            ? `${data.rot_error_rad.toFixed(4)}rad`
            : "verified";
        console.log(
          `%c[PyRoKi IK] SUCCESS (JAX: ${elapsed}ms, roundtrip: ${totalElapsed.toFixed(1)}ms | pos_err: ${posErrStr}, rot_err: ${rotErrStr})`,
          "color: #10b981; font-weight: bold;",
          {
            jointsRad: data.joints.map((r: number) => Number(r.toFixed(4))),
            posErrorM: data.pos_error_m,
            rotErrorRad: data.rot_error_rad,
          },
        );
        return data.joints;
      } else {
        console.warn(
          `%c[PyRoKi IK] UNSUCCESSFUL: ${data.error || "Tolerance limit exceeded"} (pos_err: ${(data.pos_error_m * 1000)?.toFixed(1)}mm). Checking fallbacks...`,
          "color: #f59e0b; font-weight: bold;",
          data,
        );
        return this.fallbackSolve(pos, quat, currentQ);
      }
    } catch (err) {
      console.warn(
        `%c[PyRoKi IK] Request failed (${err}), checking available fallbacks...`,
        "color: #f59e0b; font-weight: bold;",
      );
      return this.fallbackSolve(pos, quat, currentQ);
    }
  }

  /**
   * Unified asynchronous solve method respecting the currently selected solverType.
   */
  async solveAsync(
    pos: THREE.Vector3,
    quat: THREE.Quaternion,
    currentQ: number[],
  ): Promise<number[] | null> {
    if (this.solverType === "pyroki")
      return await this.solvePyroki(pos, quat, currentQ);
    if (this.solverType === "dls") return this.solveDls(pos, quat, currentQ);
    return this.solveAnalytical(pos, quat, currentQ);
  }

  /**
   * Synchronous solve method respecting active synchronous solver (dls or analytical).
   */
  solve(
    pos: THREE.Vector3,
    quat: THREE.Quaternion,
    currentQ: number[],
  ): number[] | null {
    if (this.solverType === "dls") return this.solveDls(pos, quat, currentQ);
    return this.solveAnalytical(pos, quat, currentQ);
  }

  private hasTargetChanged(): boolean {
    if (!this.lastRequestedTarget) return true;
    return (
      this.target.position.distanceToSquared(
        this.lastRequestedTarget.position,
      ) > 1e-6 ||
      this.target.quaternion.angleTo(this.lastRequestedTarget.quaternion) > 0.01
    );
  }

  private snapshotTarget(): {
    position: THREE.Vector3;
    quaternion: THREE.Quaternion;
  } {
    const target = {
      position: this.target.position.clone(),
      quaternion: this.target.quaternion.clone(),
    };
    this.lastRequestedTarget = target;
    return target;
  }

  update(mjData: MujocoData) {
    if (!this.calculating || !this.hasTargetChanged()) return;

    if (this.solverType === "pyroki" && this.isAsyncSolving) return;
    if (this.solverType === "dls" && !this.kinematics) return;

    const requestedTarget = this.snapshotTarget();
    const currentQ = this.getCurrentJoints(mjData);

    if (this.solverType === "pyroki") {
      const requestedRobotId = this.currentRobotId;
      this.isAsyncSolving = true;
      this.solvePyroki(
        requestedTarget.position,
        requestedTarget.quaternion,
        currentQ,
      )
        .then((solution) => {
          const stillCurrent =
            this.calculating &&
            this.solverType === "pyroki" &&
            this.currentRobotId === requestedRobotId &&
            this.target.position.distanceToSquared(requestedTarget.position) <
              1e-6 &&
            this.target.quaternion.angleTo(requestedTarget.quaternion) < 0.01;
          if (solution && stillCurrent)
            this.applyJointSolution(solution, mjData);
        })
        .finally(() => {
          this.isAsyncSolving = false;
        });
    } else {
      // Synchronous solvers (analytical or dls)
      const solution = this.solve(
        requestedTarget.position,
        requestedTarget.quaternion,
        currentQ,
      );
      if (solution) this.applyJointSolution(solution, mjData);
    }
  }

  setCalculating(enabled: boolean) {
    if (this.calculating !== enabled) {
      this.calculating = enabled;
      if (enabled) this.lastRequestedTarget = null;
    }
  }

  setGizmoVisible(visible: boolean) {
    this.control.getHelper().visible = visible;
    this.control.enabled = visible;
  }

  setTargetVisible(visible: boolean) {
    this.target.visible = visible;
  }

  isActuatorIkControlled(id: number): boolean {
    if (this.kinematics) {
      return this.kinematics.joints.some((j) => j.actuatorId === id);
    }
    return id >= 0 && id < this.dof;
  }

  dispose() {
    this.kinematics?.dispose();
    this.kinematics = null;
    this.dlsSolver = null;
    this.control.dispose();
  }
}
