import { SceneAssetRegistry } from "./AssetRegistry";
import type { SceneAsset, SceneBuildContext } from "./SceneModel";
import { generateGridPoints, generateJitteredGridPoints, generateRandomPoints, generateSeparatedPoints, type SpreadRegion } from "./VariationEngine";

interface PopulationProfile {
  objectCount: number;
  strategy?: "random" | "grid" | "jittered-grid" | "random-annulus";
  spreadRegion?: SpreadRegion;
  shape?: "box" | "sphere" | "cylinder";
  itemSize?: number;
  gridSpacing?: number;
  jitterFraction?: number;
  seed?: number;
  spawnRegion: { center: readonly [number, number]; minRadius: number; maxRadius: number };
  keepOutZones: { id: string; center: readonly [number, number]; radius: number; shape?: "circle" | "square" | "rectangle"; size?: number; width?: number; depth?: number }[];
  minimumSeparation: number;
  objectHeight: number;
  maxAttemptsPerObject: number;
}

const CUBE_COLORS = ["0.8 0.1 0.1 1", "0.0 0.8 0.8 1", "0.1 0.8 0.1 1", "0.8 0.8 0.1 1"];

function numeric(value: unknown, name: string): number {
  if (typeof value !== "number" || !Number.isFinite(value)) throw new Error(`Scene asset parameter "${name}" must be finite`);
  return value;
}

function rgba(parameters: Record<string, unknown>, fallback: string): string {
  const color = typeof parameters.color === "string" && /^#[0-9a-fA-F]{6}$/.test(parameters.color) ? parameters.color : null;
  const rgb = color ? [1, 3, 5].map(offset => parseInt(color.slice(offset, offset + 2), 16) / 255) : fallback.split(" ").slice(0, 3).map(Number);
  const alpha = Math.max(0, Math.min(1, numeric(parameters.alpha ?? 1, "alpha")));
  return [...rgb, alpha].map(value => value.toFixed(4)).join(" ");
}
function bodyPose(context: SceneBuildContext): string {
  const position = context.pose?.position ?? [0, 0, 0];
  if (!position.every(Number.isFinite)) throw new Error("Dynamic object position must be finite");
  const pos = position.map(value => value.toFixed(6)).join(" ");
  const quaternion = context.pose?.quaternion;
  if (quaternion && (!quaternion.every(Number.isFinite) || Math.hypot(...quaternion) < 1e-9)) throw new Error("Dynamic object rotation must be a valid quaternion");
  const quat = quaternion ? ` quat="${quaternion.map(value => value.toFixed(8)).join(" ")}"` : "";
  return ` pos="${pos}"${quat}`;
}

function friction(parameters: Record<string, unknown>, key = "friction"): number {
  const value = numeric(parameters[key] ?? 1.2, key);
  if (value < 0) throw new Error("Friction must be zero or greater");
  return value;
}
function frictionTriplet(parameters: Record<string, unknown>, key = "friction"): string {
  const item = key === "itemFriction";
  const sliding = friction(parameters, key);
  const torsionalKey = item ? "itemTorsionalFriction" : "torsionalFriction";
  const rollingKey = item ? "itemRollingFriction" : "rollingFriction";
  const torsional = numeric(parameters[torsionalKey] ?? 0.3, torsionalKey);
  const rolling = numeric(parameters[rollingKey] ?? 0.1, rollingKey);
  if (torsional < 0 || rolling < 0) throw new Error("Friction coefficients must be zero or greater");
  return sliding + " " + torsional + " " + rolling;
}

function physicalAttributes(parameters: Record<string, unknown>, fallback: string): string {
  const dynamic = parameters.dynamic === true;
  const mass = numeric(parameters.mass ?? 0.1, "mass");
  if (dynamic && mass <= 0) throw new Error("Dynamic object mass must be greater than zero");
  const condim = Math.floor(numeric(parameters.condim ?? 4, "condim"));
  if (![1, 3, 4, 6].includes(condim)) throw new Error("Contact dimension must be 1, 3, 4 or 6");
  return "rgba=\"" + rgba(parameters, fallback) + "\" friction=\"" + frictionTriplet(parameters) + "\" condim=\"" + condim + "\"" + (dynamic ? " mass=\"" + mass + "\"" : "");
}

/** Example assets for the default workcell; the generic composer knows nothing about them. */
export function createDefaultSceneAssetRegistry(): SceneAssetRegistry {
  const registry = new SceneAssetRegistry();
  const population: SceneAsset = {
    id: "stacking-cube-population",
    kind: "population",
    label: "Object population",
    description: "A reproducible population of configurable objects using a selectable distribution strategy.",
    build(parameters, context) {
      const profile = (parameters.distribution ?? parameters.profile) as PopulationProfile;
      if (!profile || !profile.spawnRegion || !Array.isArray(profile.keepOutZones)) {
        throw new Error("Object population requires a valid distribution profile");
      }
      if (!Number.isFinite(profile.objectHeight)) throw new Error("Object population objectHeight must be finite");
      const seed = Number.isInteger(profile.seed) ? profile.seed : context.seed;
      const legacyRegion: SpreadRegion = {
        shape: "circle",
        center: profile.spawnRegion.center,
        radius: profile.spawnRegion.maxRadius,
        innerRadius: profile.spawnRegion.minRadius,
      };
      const placementOptions = {
        count: profile.objectCount,
        region: profile.spreadRegion ?? legacyRegion,
        exclusions: profile.keepOutZones,
        minimumSeparation: Math.max(profile.minimumSeparation, profile.itemSize ?? 0.04),
        spacing: Math.max(profile.gridSpacing ?? profile.itemSize ?? 0.04, profile.minimumSeparation),
        maxAttemptsPerPoint: profile.maxAttemptsPerObject,
      };
      const strategy = profile.strategy ?? "random";
      const placements = strategy === "grid"
        ? generateGridPoints(placementOptions)
        : strategy === "jittered-grid"
          ? generateJitteredGridPoints(placementOptions, seed, profile.jitterFraction ?? 0.25)
          : generateRandomPoints(placementOptions, seed);
      // Free-joint bodies must be direct children of worldbody in MuJoCo.
      // Apply the population anchor translation to each member instead of
      // wrapping the generated bodies in a parent body.
      const origin = context.pose?.position ?? [0, 0, 0];
      if (!origin.every(Number.isFinite)) throw new Error("Object population position must be finite");
      const populationName = context.entityId.replace(/[^a-zA-Z0-9_]/g, "_");
      const worldbodyXml = placements.map((placement, index) => {
        const color = CUBE_COLORS[index % CUBE_COLORS.length];
        const x = placement.x + origin[0];
        const y = placement.y + origin[1];
        const z = profile.objectHeight + origin[2];
        const half = Math.max(0.0025, (profile.itemSize ?? 0.04) / 2);
        const shape = profile.shape ?? "box";
        const geom = shape === "sphere"
          ? `<geom type="sphere" size="${half}" rgba="${color}" mass="0.05" friction="1.5 0.3 0.1" condim="4"/>`
          : shape === "cylinder"
            ? `<geom type="cylinder" size="${half} ${half}" rgba="${color}" mass="0.05" friction="1.5 0.3 0.1" condim="4"/>`
            : `<geom type="box" size="${half} ${half} ${half}" rgba="${color}" mass="0.05" friction="1.5 0.3 0.1" solref="0.01 1" solimp="0.95 0.99 0.001 0.5 2" condim="4"/>`;
        return `<body name="cube_${populationName}_${index}" pos="${x.toFixed(3)} ${y.toFixed(3)} ${z.toFixed(3)}"><freejoint/>${geom}</body>`;
      }).join("");
      return { worldbodyXml, handlesPose: true };
    },
  };
  const destination: SceneAsset = {
    id: "stacking-destination",
    kind: "fixture",
    label: "Stacking destination",
    description: "Static platform used as the stacking target.",
    build(parameters) {
      const x = numeric(parameters.sizeX ?? 0.2, "sizeX");
      const y = numeric(parameters.sizeY ?? 0.2, "sizeY");
      const z = numeric(parameters.sizeZ ?? 0.01, "sizeZ");
      if ([x, y, z].some(value => value <= 0)) throw new Error("Stacking destination dimensions must be greater than zero");
      const color = rgba(parameters, "0.3 0.3 0.3 1");
      // Position is applied once by SceneComposer from entity.pose.
      return { worldbodyXml: `<body name="stack_base"><geom type="box" size="${x / 2} ${y / 2} ${z / 2}" rgba="${color}"/></body>` };
    },
  };
  const singlePick: SceneAsset = {
    id: "single-pick-object",
    kind: "object",
    label: "Single pick object and tray",
    description: "Single-cube pick-and-place example geometry.",
    build() {
      return { worldbodyXml: '<body name="cube" pos="0.4 -0.1 0.04"><freejoint/><geom type="box" size="0.02 0.02 0.02" rgba="1 0 0 1" mass="0.05" friction="2 0.3 0.1" solref="0.01 1" solimp="0.95 0.99 0.001 0.5 2" condim="4"/></body><body name="tray" pos="0.4 0.2 0.0"><geom type="box" size="0.16 0.16 0.005" pos="0 0 0.005" rgba="0.8 0.8 0.8 1"/><geom type="box" size="0.16 0.005 0.02" pos="0 0.16 0.02" rgba="0.8 0.8 0.8 1"/><geom type="box" size="0.005 0.16 0.02" pos="-0.16 0 0.02" rgba="0.8 0.8 0.8 1"/></body>' };
    },
  };
  const box: SceneAsset = {
    id: "primitive-box", kind: "geometry", label: "Box",
    description: "Static rectangular solid. Configure dimensions and color in metres.",
    build(parameters, context) {
      const name = context.entityId.replace(/[^a-zA-Z0-9_]/g, "_");
      const x = numeric(parameters.sizeX ?? 0.1, "sizeX");
      const y = numeric(parameters.sizeY ?? 0.1, "sizeY");
      const z = numeric(parameters.sizeZ ?? 0.1, "sizeZ");
      const dynamic = parameters.dynamic === true;
      const poseAttribute = dynamic ? bodyPose(context) : "";
      const attributes = physicalAttributes(parameters, "0.55 0.62 0.72 1");
      if ([x, y, z].some(value => value <= 0)) throw new Error("Box dimensions must be greater than zero");
      return { worldbodyXml: `<body name="${dynamic ? "cube_" + name : "scene_box_" + name}"${poseAttribute}>${dynamic ? "<freejoint/>" : ""}<geom type="box" size="${x / 2} ${y / 2} ${z / 2}" ${attributes}/></body>`, handlesPose: dynamic };
    },
  };
  const cylinder: SceneAsset = {
    id: "primitive-cylinder", kind: "geometry", label: "Cylinder",
    description: "Static cylinder. Configure radius, height and color in metres.",
    build(parameters, context) {
      const name = context.entityId.replace(/[^a-zA-Z0-9_]/g, "_");
      const radius = numeric(parameters.radius ?? 0.05, "radius");
      const height = numeric(parameters.height ?? 0.1, "height");
      const dynamic = parameters.dynamic === true;
      const poseAttribute = dynamic ? bodyPose(context) : "";
      const attributes = physicalAttributes(parameters, "0.62 0.58 0.48 1");
      if (radius <= 0 || height <= 0) throw new Error("Cylinder dimensions must be greater than zero");
      return { worldbodyXml: `<body name="${dynamic ? "cube_" + name : "scene_cylinder_" + name}"${poseAttribute}>${dynamic ? "<freejoint/>" : ""}<geom type="cylinder" size="${radius} ${height / 2}" ${attributes}/></body>`, handlesPose: dynamic };
    },
  };
  const workSurface: SceneAsset = {
    id: "work-surface", kind: "fixture", label: "Work surface",
    description: "Table with a top and four legs; place it using the entity transform.",
    build(parameters, context) {
      const name = context.entityId.replace(/[^a-zA-Z0-9_]/g, "_");
      const width = numeric(parameters.width ?? 0.8, "width");
      const depth = numeric(parameters.depth ?? 0.6, "depth");
      const height = numeric(parameters.height ?? 0.04, "height");
      const legHeight = numeric(parameters.legHeight ?? 0.7, "legHeight");
      if ([width, depth, height, legHeight].some(value => value <= 0)) throw new Error("Work surface dimensions must be greater than zero");
      const color = rgba(parameters, "0.42 0.46 0.52 1");
      const contact = frictionTriplet(parameters);
      const legX = width / 2 - 0.035, legY = depth / 2 - 0.035;
      const topZ = legHeight + height / 2;
      const legs = [[-legX,-legY],[legX,-legY],[-legX,legY],[legX,legY]]
        .map(([x,y], index) => `<geom name="scene_table_${name}_leg_${index}" type="box" pos="${x} ${y} ${legHeight / 2}" size="0.035 0.035 ${legHeight / 2}" rgba="${color}" friction="${contact}"/>`)
        .join("");
      return { worldbodyXml: `<body name="scene_work_surface_${name}"><geom name="scene_table_${name}_top" type="box" pos="0 0 ${topZ}" size="${width / 2} ${depth / 2} ${height / 2}" rgba="${color}" friction="${contact}"/>${legs}</body>` };
    },
  };
  const sphere: SceneAsset = {
    id: "primitive-sphere", kind: "geometry", label: "Sphere",
    description: "Static sphere. Configure radius and color in metres.",
    build(parameters, context) {
      const name = context.entityId.replace(/[^a-zA-Z0-9_]/g, "_");
      const radius = numeric(parameters.radius ?? 0.05, "radius");
      const dynamic = parameters.dynamic === true;
      const poseAttribute = dynamic ? bodyPose(context) : "";
      const attributes = physicalAttributes(parameters, "0.32 0.62 0.86 1");
      if (radius <= 0) throw new Error("Sphere radius must be greater than zero");
      return { worldbodyXml: `<body name="${dynamic ? "cube_" + name : "scene_sphere_" + name}"${poseAttribute}>${dynamic ? "<freejoint/>" : ""}<geom type="sphere" size="${radius}" ${attributes}/></body>`, handlesPose: dynamic };
    },
  };
  const plate: SceneAsset = {
    id: "drop-plate", kind: "fixture", label: "Drop plate",
    description: "Low-profile rectangular plate for receiving or staging parts.",
    build(parameters, context) {
      const name = context.entityId.replace(/[^a-zA-Z0-9_]/g, "_");
      const width = numeric(parameters.width ?? 0.3, "width");
      const depth = numeric(parameters.depth ?? 0.24, "depth");
      const thickness = numeric(parameters.thickness ?? 0.012, "thickness");
      const dynamic = parameters.dynamic === true;
      const poseAttribute = dynamic ? bodyPose(context) : "";
      const attributes = physicalAttributes(parameters, "0.28 0.34 0.42 1");
      if ([width, depth, thickness].some(value => value <= 0)) throw new Error("Plate dimensions must be greater than zero");
      return { worldbodyXml: `<body name="${dynamic ? "cube_" + name : "scene_plate_" + name}"${poseAttribute}>${dynamic ? "<freejoint/>" : ""}<geom type="box" size="${width / 2} ${depth / 2} ${thickness / 2}" ${attributes}/></body>`, handlesPose: dynamic };
    },
  };
  const bin: SceneAsset = {
    id: "container-bin", kind: "fixture", label: "Pick bin",
    description: "Open-top bin. Set its dimensions, then populate it with free-joint parts for pick-and-pack tasks.",
    build(parameters, context) {
      const name = context.entityId.replace(/[^a-zA-Z0-9_]/g, "_");
      const width = numeric(parameters.width ?? 0.36, "width");
      const depth = numeric(parameters.depth ?? 0.28, "depth");
      const height = numeric(parameters.height ?? 0.16, "height");
      const wall = numeric(parameters.wallThickness ?? 0.008, "wallThickness");
      const count = Math.floor(numeric(parameters.itemCount ?? 0, "itemCount"));
      const size = numeric(parameters.itemSize ?? 0.035, "itemSize");
      const spacing = numeric(parameters.itemSpacing ?? 0.004, "itemSpacing");
      const shape = typeof parameters.itemShape === "string" ? parameters.itemShape : "box";
      if ([width, depth, height, wall, size].some(value => value <= 0) || spacing < 0 || count < 0 || count > 200) {
        throw new Error("Bin dimensions, item size, count or spacing are invalid");
      }
      if (!["box", "sphere", "cylinder"].includes(shape)) throw new Error("Bin itemShape must be box, sphere or cylinder");
      const pose = context.pose?.position ?? [0, 0, 0];
      if (!pose.every(Number.isFinite)) throw new Error("Pick-bin position must be finite");
      const quaternion = context.pose?.quaternion;
      if (quaternion && (Math.abs(quaternion[1]) > 1e-8 || Math.abs(quaternion[2]) > 1e-8 || Math.abs(quaternion[3]) > 1e-8 || Math.abs(Math.abs(quaternion[0]) - 1) > 1e-8)) {
        throw new Error("Pick-bin rotation is not supported yet; use world-aligned bins");
      }
      const binColor = rgba(parameters, "0.32 0.37 0.44 1");
      const binFriction = frictionTriplet(parameters);
      const itemColor = rgba({ color: parameters.itemColor ?? "#299dcf", alpha: parameters.itemAlpha ?? 1 }, "0.16 0.62 0.84 1");
      const itemMass = numeric(parameters.itemMass ?? 0.04, "itemMass");
      const itemFriction = frictionTriplet(parameters, "itemFriction");
      if (itemMass <= 0) throw new Error("Item mass must be greater than zero");
      const floorZ = 0.006;
      const innerWidth = width - wall * 2, innerDepth = depth - wall * 2;
      if (innerWidth < size || innerDepth < size || height < floorZ + size + wall) {
        throw new Error("Bin interior is too small for the configured item dimensions");
      }
      const pitch = size + spacing;
      const columns = Math.max(1, Math.floor((innerWidth - spacing) / pitch));
      const rows = Math.max(1, Math.floor((innerDepth - spacing) / pitch));
      const layers = Math.max(1, Math.floor((height - wall - floorZ - spacing) / pitch));
      if (count > columns * rows * layers) throw new Error(`Bin capacity is ${columns * rows * layers} items at the current size and spacing`);
      const floor = `<geom name="bin_${name}_floor" type="box" pos="${pose[0]} ${pose[1]} ${pose[2] + floorZ / 2}" size="${width / 2} ${depth / 2} ${floorZ / 2}" rgba="${binColor}" friction="${binFriction}"/>`;
      const walls = [
        [0, -depth / 2 + wall / 2, height / 2, width / 2, wall / 2, height / 2],
        [0, depth / 2 - wall / 2, height / 2, width / 2, wall / 2, height / 2],
        [-width / 2 + wall / 2, 0, height / 2, wall / 2, depth / 2, height / 2],
        [width / 2 - wall / 2, 0, height / 2, wall / 2, depth / 2, height / 2],
      ].map((v, i) => `<geom name="bin_${name}_wall_${i}" type="box" pos="${pose[0] + v[0]} ${pose[1] + v[1]} ${pose[2] + v[2]}" size="${v[3]} ${v[4]} ${v[5]}" rgba="${binColor}" friction="${binFriction}"/>`).join("");
      const items = Array.from({ length: count }, (_, index) => {
        const layer = Math.floor(index / (columns * rows));
        const row = Math.floor((index % (columns * rows)) / columns);
        const column = index % columns;
        const x = pose[0] - (columns - 1) * pitch / 2 + column * pitch;
        const y = pose[1] - (rows - 1) * pitch / 2 + row * pitch;
        const z = pose[2] + floorZ + size / 2 + layer * pitch;
        const geom = shape === "sphere"
          ? `<geom type="sphere" size="${size / 2}" mass="${itemMass}" rgba="${itemColor}" friction="${itemFriction}"/>`
          : shape === "cylinder"
            ? `<geom type="cylinder" size="${size / 2} ${size / 2}" mass="${itemMass}" rgba="${itemColor}" friction="${itemFriction}"/>`
            : `<geom type="box" size="${size / 2} ${size / 2} ${size / 2}" mass="${itemMass}" rgba="${itemColor}" friction="${itemFriction}"/>`;
        return `<body name="cube_${name}_item_${index}" pos="${x} ${y} ${z}"><freejoint/>${geom}</body>`;
      }).join("");
      return { worldbodyXml: `<body name="scene_bin_${name}">${floor}${walls}</body>${items}`, handlesPose: true };
    },
  };
  return registry.register(population).register(destination).register(singlePick)
    .register(box).register(cylinder).register(workSurface).register(sphere).register(plate).register(bin);
}

/** Read-only catalog for the default example workcell. */
export function listDefaultSceneAssets() {
  return createDefaultSceneAssetRegistry().list();
}
