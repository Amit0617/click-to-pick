import type { SceneDefinition, ScenePose } from "./scene/SceneModel";

/**
 * Application-level boundary between environment and robot configuration.
 * Robot configuration remains owned by the robot subsystem; this type only
 * references it so the simulation assembler can bring both domains together.
 */
export interface RobotInstance {
  id: string;
  model: string;
  pose?: ScenePose;
  /** Opaque robot-subsystem configuration; never interpreted by SceneComposer. */
  configuration?: Record<string, unknown>;
}

export interface SimulationConfiguration {
  scene: SceneDefinition;
  robots: RobotInstance[];
}
