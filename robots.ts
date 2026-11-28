/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { IkSolverType } from './IkSystem';

export interface RobotSpec {
  id: string;
  name: string;
  shortName: string;
  manufacturer: string;
  dof: number;
  /** Ordered scalar arm joints in the MuJoCo model. */
  jointNames: string[];
  menageriePath: string; // Directory in google-deepmind/mujoco_menagerie
  gripperMenageriePath?: string; // Optional gripper repository path
  gripperXmlFile?: string; // e.g. '2f85.xml'
  gripperName: string;
  attachmentSiteName?: string; // e.g. 'attachment_site'
  sceneFile: string;
  pyrokiRobotId: string;
  defaultSolver: IkSolverType;
  availableSolvers: IkSolverType[];
  initialJoints: number[];
  homeJoints: number[];
  tcpSiteName: string;
  gripperActuatorName: string;
  gripperOpenVal: number;
  gripperCloseVal: number;
  description: string;
  badge: string;
  specs: {
    reach: string;
    payload: string;
    repeatability: string;
    weight: string;
  };
}

export const ROBOT_CONFIGS: Record<string, RobotSpec> = {
  franka_panda: {
    id: 'franka_panda',
    name: 'Franka Emika Panda',
    shortName: 'Franka Panda',
    manufacturer: 'Franka Robotics',
    dof: 7,
    jointNames: ['joint1', 'joint2', 'joint3', 'joint4', 'joint5', 'joint6', 'joint7'],
    menageriePath: 'franka_emika_panda',
    gripperName: 'Panda Gripper',
    sceneFile: 'scene.xml',
    pyrokiRobotId: 'franka_panda',
    defaultSolver: 'pyroki',
    availableSolvers: ['pyroki', 'analytical', 'dls'],
    initialJoints: [1.707, -1.754, 0.003, -2.702, 0.003, 0.951, 2.490],
    homeJoints: [1.707, -1.754, 0.003, -2.702, 0.003, 0.951, 2.490],
    tcpSiteName: 'tcp',
    gripperActuatorName: 'gripper',
    gripperOpenVal: 255,
    gripperCloseVal: 0,
    description: '7-DOF research manipulator with torque sensors and high dynamic responsiveness.',
    badge: '7-DOF Research Arm',
    specs: {
      reach: '855 mm',
      payload: '3.0 kg',
      repeatability: '±0.1 mm',
      weight: '18 kg',
    },
  },
  ur5e: {
    id: 'ur5e',
    name: 'Universal Robots UR5e',
    shortName: 'UR5e + Robotiq 2F-85',
    manufacturer: 'Universal Robots',
    dof: 6,
    jointNames: ['shoulder_pan_joint', 'shoulder_lift_joint', 'elbow_joint', 'wrist_1_joint', 'wrist_2_joint', 'wrist_3_joint'],
    menageriePath: 'universal_robots_ur5e',
    gripperMenageriePath: 'robotiq_2f85',
    gripperXmlFile: '2f85.xml',
    gripperName: 'Robotiq 2F-85',
    attachmentSiteName: 'attachment_site',
    sceneFile: 'scene.xml',
    pyrokiRobotId: 'ur5e',
    defaultSolver: 'pyroki',
    availableSolvers: ['pyroki', 'dls'],
    initialJoints: [1.5, -2.2708, 2.2708, -1.5708, -1.5708, 0.0],
    homeJoints: [1.5, -2.2708, 2.2708, -1.5708, -1.5708, 0.0],
    tcpSiteName: 'tcp',
    gripperActuatorName: 'gripper',
    gripperOpenVal: 255,
    gripperCloseVal: 0,
    description: '6-DOF industrial collaborative robot integrated with Robotiq 2F-85 adaptive parallel gripper.',
    badge: '6-DOF Cobot + 2F-85',
    specs: {
      reach: '850 mm',
      payload: '5.0 kg',
      repeatability: '±0.03 mm',
      weight: '20.6 kg',
    },
  },
};

export const DEFAULT_ROBOT_ID = 'ur5e';
