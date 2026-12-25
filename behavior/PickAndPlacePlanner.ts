import * as THREE from "three";

export interface PickAndPlaceTargets {
  cube: THREE.Vector3;
  drop: THREE.Vector3;
  hoverZ: number;
  dropZ: number;
}

/**
 * Resolve the object approach/grasp point and tray placement point in world space.
 * This is deliberately independent of MuJoCo and the behavior-tree runtime so
 * both legacy and behavior-tree executors can use the same task geometry.
 */
export function resolvePickAndPlaceTargets(
  cubeWorldPosition: THREE.Vector3,
  trayWorldPosition: THREE.Vector3,
  isStacking: boolean,
  droppedCount: number,
  explicitTarget: boolean,
  traySurfaceZ = trayWorldPosition.z + 0.005,
): PickAndPlaceTargets {
  const cube = cubeWorldPosition.clone();
  // Vision/click targets describe the cube-top plane; compensate to the TCP
  // grasp plane exactly as the previous SequenceAnimator implementation did.
  if (explicitTarget) cube.z -= 0.02;

  const drop = trayWorldPosition.clone();
  let hoverZ = trayWorldPosition.z + 0.2;
  let dropZ = trayWorldPosition.z + 0.05;

  if (isStacking) {
    const layerIndex = Math.floor(droppedCount / 9);
    const positionInLayer = droppedCount % 9;
    const row = Math.floor(positionInLayer / 3);
    const column = positionInLayer % 3;

    drop.x += (row - 1) * 0.06;
    drop.y += (column - 1) * 0.06;
    // Preserve the existing cube/gripper clearance, but anchor it to the
    // actual top surface so changing destination thickness moves the drop.
    dropZ = traySurfaceZ + 0.02 + layerIndex * 0.04 + 0.02 + 0.04;
    hoverZ = dropZ + 0.1;
    drop.z = dropZ;
  }

  return { cube, drop, hoverZ, dropZ };
}
