/**
 * MuJoCo implementation of the IKKinematics contract.
 *
 * Uses an isolated MjData and MuJoCo's native mj_jacSite API. The solver
 * therefore uses the exact Jacobian of the loaded MJCF model, without finite
 * differences or a second robot-description model.
 */
import * as THREE from 'three';
import { IKKinematics, IKPose } from './DampedLeastSquaresIK';
import { MujocoData, MujocoModel, MujocoModule } from './types';

export interface MuJoCoJointBinding {
    name: string;
    jointId: number;
    actuatorId: number;
    qposAddress: number;
    dofAddress: number;
    lowerLimit: number;
    upperLimit: number;
}

function quaternionFromSiteMatrix(matrix: ArrayLike<number>, offset: number): THREE.Quaternion {
    const transform = new THREE.Matrix4().set(
        matrix[offset], matrix[offset + 1], matrix[offset + 2], 0,
        matrix[offset + 3], matrix[offset + 4], matrix[offset + 5], 0,
        matrix[offset + 6], matrix[offset + 7], matrix[offset + 8], 0,
        0, 0, 0, 1,
    );
    return new THREE.Quaternion().setFromRotationMatrix(transform).normalize();
}


export class MuJoCoKinematics implements IKKinematics {
    readonly joints: MuJoCoJointBinding[];
    readonly lowerLimits: number[];
    readonly upperLimits: number[];
    private readonly scratch: MujocoData;
    private readonly jacpBuffer: MujocoDoubleBuffer;
    private readonly jacrBuffer: MujocoDoubleBuffer;
    private referenceQpos: Float64Array;
    private disposed = false;

    constructor(
        private readonly mujoco: MujocoModule,
        private readonly model: MujocoModel,
        private readonly liveData: MujocoData,
        readonly siteId: number,
        joints: MuJoCoJointBinding[],
    ) {
        if (typeof mujoco.mj_jacSite !== 'function') {
            throw new Error('MuJoCo WASM binding does not expose mj_jacSite');
        }
        if (siteId < 0 || siteId >= model.nsite) throw new Error('Invalid MuJoCo TCP site id');
        if (joints.length === 0) throw new Error('IK requires at least one actuated joint');
        this.joints = joints;
        this.lowerLimits = joints.map(j => j.lowerLimit);
        this.upperLimits = joints.map(j => j.upperLimit);
        this.scratch = new mujoco.MjData(model);
        this.jacpBuffer = new mujoco.DoubleBuffer(3 * model.nv);
        this.jacrBuffer = new mujoco.DoubleBuffer(3 * model.nv);
        this.referenceQpos = new Float64Array(liveData.qpos);
    }

    /** Refresh non-arm coordinates and the current arm configuration. */
    captureReference(): number[] {
        this.referenceQpos = new Float64Array(this.liveData.qpos);
        return this.joints.map(j => this.liveData.qpos[j.qposAddress]);
    }

    private forward(joints: readonly number[]): IKPose {
        this.scratch.qpos.set(this.referenceQpos);
        for (let i = 0; i < this.joints.length; i++) {
            this.scratch.qpos[this.joints[i].qposAddress] = joints[i];
        }
        this.mujoco.mj_forward(this.model, this.scratch);
        const p = this.scratch.site_xpos;
        const m = this.scratch.site_xmat;
        return {
            position: new THREE.Vector3(p[this.siteId * 3], p[this.siteId * 3 + 1], p[this.siteId * 3 + 2]),
            quaternion: quaternionFromSiteMatrix(m, this.siteId * 9),
        };
    }

    evaluate(joints: readonly number[]) {
        const pose = this.forward(joints);
        const nv = this.model.nv;
        const mjJacSite = this.mujoco.mj_jacSite;
        if (typeof mjJacSite !== 'function') {
            throw new Error('MuJoCo WASM binding does not expose mj_jacSite');
        }

        // MuJoCo writes 3 x nv translational and rotational Jacobians.
        // Keep the full nv columns because the arm joints need not be
        // contiguous in qvel; select configured columns by dofAddress.
        mjJacSite(this.model, this.scratch, this.jacpBuffer, this.jacrBuffer, this.siteId);
        const jacp = this.jacpBuffer.GetView();
        const jacr = this.jacrBuffer.GetView();

        const n = this.joints.length;
        const jacobian = Array.from({ length: 6 }, () => Array(n).fill(0));
        for (let col = 0; col < n; col++) {
            const dof = this.joints[col].dofAddress;
            for (let row = 0; row < 3; row++) {
                jacobian[row][col] = jacp[row * nv + dof];
                jacobian[row + 3][col] = jacr[row * nv + dof];
            }
        }
        return { pose, jacobian };
    }

    /** Apply a solved arm configuration to controls, not directly to qpos. */
    applyControls(solution: readonly number[], data = this.liveData): void {
        for (let i = 0; i < Math.min(solution.length, this.joints.length); i++) {
            data.ctrl[this.joints[i].actuatorId] = solution[i];
        }
    }

    dispose(): void {
        if (this.disposed) return;
        this.disposed = true;
        this.scratch.delete();
        this.jacpBuffer.delete();
        this.jacrBuffer.delete();
    }
}

/**
 * Resolve a configured list of scalar hinge/slide joints to their MuJoCo
 * qpos, dof and actuator addresses. Names make the mapping independent of
 * model ordering and gripper actuators.
 */
export function resolveMuJoCoJoints(
    model: MujocoModel,
    getName: (address: number) => string,
    jointNames: readonly string[],
): MuJoCoJointBinding[] {
    const bindings: MuJoCoJointBinding[] = [];
    const usedActuators = new Set<number>();

    for (const name of jointNames) {
        let jointId = -1;
        for (let id = 0; id < model.njnt; id++) {
            if (getName(model.name_jntadr[id]) === name) {
                jointId = id;
                break;
            }
        }
        if (jointId < 0) throw new Error(`MuJoCo joint "${name}" not found`);

        // MuJoCo joint types: slide=2, hinge=3. Both have scalar qpos and dof.
        const type = model.jnt_type?.[jointId];
        if (type !== 2 && type !== 3) {
            throw new Error(`IK joint "${name}" must be a scalar hinge or slide joint`);
        }

        let actuatorId = -1;
        for (let id = 0; id < model.nu; id++) {
            const transmittedJoint = model.actuator_trnid[2 * id];
            if (transmittedJoint === jointId && !usedActuators.has(id)) {
                actuatorId = id;
                break;
            }
        }
        if (actuatorId < 0) throw new Error(`No direct joint actuator found for "${name}"`);
        usedActuators.add(actuatorId);

        const limited = model.jnt_limited?.[jointId] === 1;
        const range = model.jnt_range;
        bindings.push({
            name,
            jointId,
            actuatorId,
            qposAddress: model.jnt_qposadr[jointId],
            dofAddress: model.jnt_dofadr[jointId],
            lowerLimit: limited ? range[jointId * 2] : -Infinity,
            upperLimit: limited ? range[jointId * 2 + 1] : Infinity,
        });
    }
    return bindings;
}
