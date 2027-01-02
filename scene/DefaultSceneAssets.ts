import { SceneAssetRegistry } from "./AssetRegistry";
import type { SceneAsset, SceneAssetParameterDefinition, SceneBuildContext } from "./SceneModel";
import { generateGridPoints, generateJitteredGridPoints, generateRandomPoints, generateSeparatedPoints, type SpreadRegion } from "./VariationEngine";

interface PopulationProfile {
  objectCount: number;
  strategy?: "random" | "grid" | "jittered-grid" | "random-annulus";
  spreadRegion?: SpreadRegion;
  shape?: "box" | "sphere" | "cylinder";
  itemGeometry: { sizeX?: number; sizeY?: number; sizeZ?: number; radius?: number; height?: number };
  gridSpacing?: number;
  jitterFraction?: number;
  seed?: number;
  spawnRegion: { center: readonly [number, number]; minRadius: number; maxRadius: number };
  keepOutZones: { id: string; center: readonly [number, number]; radius: number; shape?: "circle" | "square" | "rectangle"; size?: number; width?: number; depth?: number }[];
  minimumSeparation: number;
  maxAttemptsPerObject: number;
}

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

const BOX_GEOMETRY_PARAMETERS: readonly SceneAssetParameterDefinition[] = [
  { key: "sizeX", label: "Width", type: "number", defaultValue: 0.1, step: 0.01, min: 0.005 },
  { key: "sizeY", label: "Length", type: "number", defaultValue: 0.1, step: 0.01, min: 0.005 },
  { key: "sizeZ", label: "Height", type: "number", defaultValue: 0.1, step: 0.01, min: 0.005 },
];
const CYLINDER_GEOMETRY_PARAMETERS: readonly SceneAssetParameterDefinition[] = [
  { key: "radius", label: "Radius", type: "number", defaultValue: 0.05, step: 0.01, min: 0.0025 },
  { key: "height", label: "Height", type: "number", defaultValue: 0.1, step: 0.01, min: 0.005 },
];
const SPHERE_GEOMETRY_PARAMETERS: readonly SceneAssetParameterDefinition[] = [
  { key: "radius", label: "Radius", type: "number", defaultValue: 0.05, step: 0.01, min: 0.0025 },
];
const STACKING_DESTINATION_PARAMETERS: readonly SceneAssetParameterDefinition[] = [
  { key: "sizeX", label: "Width", type: "number", defaultValue: 0.2, step: 0.01, min: 0.005 },
  { key: "sizeY", label: "Length", type: "number", defaultValue: 0.2, step: 0.01, min: 0.005 },
  { key: "sizeZ", label: "Thickness", type: "number", defaultValue: 0.01, step: 0.005, min: 0.005 },
];
const WORK_SURFACE_PARAMETERS: readonly SceneAssetParameterDefinition[] = [
  { key: "width", label: "Width", type: "number", defaultValue: 0.8, step: 0.05, min: 0.005 },
  { key: "length", label: "Length", type: "number", defaultValue: 0.6, step: 0.05, min: 0.005 },
  { key: "height", label: "Top thickness", type: "number", defaultValue: 0.04, step: 0.01, min: 0.005 },
  { key: "legHeight", label: "Leg height", type: "number", defaultValue: 0.7, step: 0.05, min: 0.005 },
];
const DROP_PLATE_PARAMETERS: readonly SceneAssetParameterDefinition[] = [
  { key: "width", label: "Width", type: "number", defaultValue: 0.3, step: 0.01, min: 0.005 },
  { key: "length", label: "Length", type: "number", defaultValue: 0.24, step: 0.01, min: 0.005 },
  { key: "thickness", label: "Thickness", type: "number", defaultValue: 0.012, step: 0.005, min: 0.005 },
];
const CONTAINER_BIN_PARAMETERS: readonly SceneAssetParameterDefinition[] = [
  { key: "width", label: "Bin width", type: "number", defaultValue: 0.36, step: 0.01, min: 0.005 },
  { key: "length", label: "Bin length", type: "number", defaultValue: 0.28, step: 0.01, min: 0.005 },
  { key: "height", label: "Bin height", type: "number", defaultValue: 0.16, step: 0.01, min: 0.005 },
  { key: "wallThickness", label: "Wall thickness", type: "number", defaultValue: 0.008, step: 0.002, min: 0.001 },
];

function parameterDefault(definitions: readonly SceneAssetParameterDefinition[], key: string): number {
  const definition = definitions.find(item => item.key === key);
  if (!definition) throw new Error(`Unknown geometry parameter "${key}"`);
  return definition.defaultValue;
}

function boxGeometry(parameters: Record<string, unknown>, attributes: string): string {
  const x = numeric(parameters.sizeX ?? parameterDefault(BOX_GEOMETRY_PARAMETERS, "sizeX"), "sizeX");
  const y = numeric(parameters.sizeY ?? parameterDefault(BOX_GEOMETRY_PARAMETERS, "sizeY"), "sizeY");
  const z = numeric(parameters.sizeZ ?? parameterDefault(BOX_GEOMETRY_PARAMETERS, "sizeZ"), "sizeZ");
  if ([x, y, z].some(value => value <= 0)) throw new Error("Box dimensions must be greater than zero");
  return `<geom type="box" size="${x / 2} ${y / 2} ${z / 2}" ${attributes}/>`;
}

function cylinderGeometry(parameters: Record<string, unknown>, attributes: string): string {
  const radius = numeric(parameters.radius ?? parameterDefault(CYLINDER_GEOMETRY_PARAMETERS, "radius"), "radius");
  const height = numeric(parameters.height ?? parameterDefault(CYLINDER_GEOMETRY_PARAMETERS, "height"), "height");
  if (radius <= 0 || height <= 0) throw new Error("Cylinder dimensions must be greater than zero");
  return `<geom type="cylinder" size="${radius} ${height / 2}" ${attributes}/>`;
}

function sphereGeometry(parameters: Record<string, unknown>, attributes: string): string {
  const radius = numeric(parameters.radius ?? parameterDefault(SPHERE_GEOMETRY_PARAMETERS, "radius"), "radius");
  if (radius <= 0) throw new Error("Sphere radius must be greater than zero");
  return `<geom type="sphere" size="${radius}" ${attributes}/>`;
}

/** Example assets for the default workcell; the generic composer knows nothing about them. */
export function createDefaultSceneAssetRegistry(): SceneAssetRegistry {
  const registry = new SceneAssetRegistry();
  const population: SceneAsset = {
    id: "object-population",
    kind: "population",
    label: "Object population",
    description: "A reproducible population of configurable objects using a selectable distribution strategy.",
    build(parameters, context) {
      const profile = (parameters.distribution ?? parameters.profile) as PopulationProfile;
      if (!profile || !profile.spawnRegion || !Array.isArray(profile.keepOutZones)) {
        throw new Error("Object population requires a valid distribution profile");
      }
      const seed = Number.isInteger(profile.seed) ? profile.seed : context.seed;
      const legacyRegion: SpreadRegion = {
        shape: "circle",
        center: profile.spawnRegion.center,
        radius: profile.spawnRegion.maxRadius,
      };
      const placementOptions = {
        count: profile.objectCount,
        region: profile.spreadRegion ?? legacyRegion,
        exclusions: profile.keepOutZones,
        minimumSeparation: Math.max(profile.minimumSeparation, profile.itemGeometry.sizeX ?? profile.itemGeometry.radius ?? 0.04),
        spacing: Math.max(profile.gridSpacing ?? profile.itemGeometry.sizeX ?? profile.itemGeometry.radius ?? 0.04, profile.minimumSeparation),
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
      const memberPositionOverrides = parameters.memberPositionOverrides && typeof parameters.memberPositionOverrides === "object"
        ? parameters.memberPositionOverrides as Record<string, unknown>
        : {};
      const worldbodyXml = placements.map((placement, index) => {
        const color = rgba(parameters, "0.55 0.62 0.72 1");
        const mass = numeric(parameters.mass ?? 0.05, "mass");
        if (mass <= 0) throw new Error("Population item mass must be greater than zero");
        const contact = `rgba="${color}" mass="${mass}" friction="${frictionTriplet(parameters)}" condim="${Math.floor(numeric(parameters.condim ?? 4, "condim"))}"`;
        const override = memberPositionOverrides[String(index)];
        const hasOverride = Array.isArray(override) && override.length === 3 && override.every(value => typeof value === "number" && Number.isFinite(value));
        const x = hasOverride ? (override as number[])[0] : placement.x + origin[0];
        const y = hasOverride ? (override as number[])[1] : placement.y + origin[1];
        const z = hasOverride ? (override as number[])[2] : origin[2];
        const geometry = profile.itemGeometry;
        const shape = profile.shape ?? "box";
        const geom = shape === "sphere"
          ? sphereGeometry(geometry, contact)
          : shape === "cylinder"
            ? cylinderGeometry(geometry, contact)
            : boxGeometry(geometry, `${contact} solref="0.01 1" solimp="0.95 0.99 0.001 0.5 2"`);
        return `<body name="item_${populationName}__member__${index}" pos="${x.toFixed(3)} ${y.toFixed(3)} ${z.toFixed(3)}"><freejoint/>${geom}</body>`;
      }).join("");
      return { worldbodyXml, handlesPose: true };
    },
  };
  const destination: SceneAsset = {
    id: "stacking-destination",
    kind: "fixture",
    label: "Stacking destination",
    description: "Static platform used as the stacking target.",
    parameterDefinitions: STACKING_DESTINATION_PARAMETERS,
    build(parameters) {
      const x = numeric(parameters.sizeX ?? parameterDefault(STACKING_DESTINATION_PARAMETERS, "sizeX"), "sizeX");
      const y = numeric(parameters.sizeY ?? parameterDefault(STACKING_DESTINATION_PARAMETERS, "sizeY"), "sizeY");
      const z = numeric(parameters.sizeZ ?? parameterDefault(STACKING_DESTINATION_PARAMETERS, "sizeZ"), "sizeZ");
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
    parameterDefinitions: BOX_GEOMETRY_PARAMETERS,
    build(parameters, context) {
      const name = context.entityId.replace(/[^a-zA-Z0-9_]/g, "_");
      const dynamic = parameters.dynamic === true;
      const poseAttribute = dynamic ? bodyPose(context) : "";
      const attributes = physicalAttributes(parameters, "0.55 0.62 0.72 1");
      return { worldbodyXml: `<body name="${dynamic ? "cube_" + name : "scene_box_" + name}"${poseAttribute}>${dynamic ? "<freejoint/>" : ""}${boxGeometry(parameters, attributes)}</body>`, handlesPose: dynamic };
    },
  };
  const cylinder: SceneAsset = {
    id: "primitive-cylinder", kind: "geometry", label: "Cylinder",
    description: "Static cylinder. Configure radius, height and color in metres.",
    parameterDefinitions: CYLINDER_GEOMETRY_PARAMETERS,
    build(parameters, context) {
      const name = context.entityId.replace(/[^a-zA-Z0-9_]/g, "_");
      const dynamic = parameters.dynamic === true;
      const poseAttribute = dynamic ? bodyPose(context) : "";
      const attributes = physicalAttributes(parameters, "0.62 0.58 0.48 1");
      return { worldbodyXml: `<body name="${dynamic ? "cube_" + name : "scene_cylinder_" + name}"${poseAttribute}>${dynamic ? "<freejoint/>" : ""}${cylinderGeometry(parameters, attributes)}</body>`, handlesPose: dynamic };
    },
  };
  const workSurface: SceneAsset = {
    id: "work-surface", kind: "fixture", label: "Work surface",
    description: "Table with a top and four legs; place it using the entity transform.",
    parameterDefinitions: WORK_SURFACE_PARAMETERS,
    build(parameters, context) {
      const name = context.entityId.replace(/[^a-zA-Z0-9_]/g, "_");
      const width = numeric(parameters.width ?? parameterDefault(WORK_SURFACE_PARAMETERS, "width"), "width");
      const length = numeric(parameters.length ?? parameterDefault(WORK_SURFACE_PARAMETERS, "length"), "length");
      const height = numeric(parameters.height ?? parameterDefault(WORK_SURFACE_PARAMETERS, "height"), "height");
      const legHeight = numeric(parameters.legHeight ?? parameterDefault(WORK_SURFACE_PARAMETERS, "legHeight"), "legHeight");
      if ([width, length, height, legHeight].some(value => value <= 0)) throw new Error("Work surface dimensions must be greater than zero");
      const color = rgba(parameters, "0.42 0.46 0.52 1");
      const contact = frictionTriplet(parameters);
      const legX = width / 2 - 0.035, legY = length / 2 - 0.035;
      const topZ = legHeight + height / 2;
      const legs = [[-legX,-legY],[legX,-legY],[-legX,legY],[legX,legY]]
        .map(([x,y], index) => `<geom name="scene_table_${name}_leg_${index}" type="box" pos="${x} ${y} ${legHeight / 2}" size="0.035 0.035 ${legHeight / 2}" rgba="${color}" friction="${contact}"/>`)
        .join("");
      return { worldbodyXml: `<body name="scene_work_surface_${name}"><geom name="scene_table_${name}_top" type="box" pos="0 0 ${topZ}" size="${width / 2} ${length / 2} ${height / 2}" rgba="${color}" friction="${contact}"/>${legs}</body>` };
    },
  };
  const sphere: SceneAsset = {
    id: "primitive-sphere", kind: "geometry", label: "Sphere",
    description: "Static sphere. Configure radius and color in metres.",
    parameterDefinitions: SPHERE_GEOMETRY_PARAMETERS,
    build(parameters, context) {
      const name = context.entityId.replace(/[^a-zA-Z0-9_]/g, "_");
      const dynamic = parameters.dynamic === true;
      const poseAttribute = dynamic ? bodyPose(context) : "";
      const attributes = physicalAttributes(parameters, "0.32 0.62 0.86 1");
      return { worldbodyXml: `<body name="${dynamic ? "cube_" + name : "scene_sphere_" + name}"${poseAttribute}>${dynamic ? "<freejoint/>" : ""}${sphereGeometry(parameters, attributes)}</body>`, handlesPose: dynamic };
    },
  };
  const plate: SceneAsset = {
    id: "drop-plate", kind: "fixture", label: "Drop plate",
    description: "Low-profile rectangular plate for receiving or staging parts.",
    parameterDefinitions: DROP_PLATE_PARAMETERS,
    build(parameters, context) {
      const name = context.entityId.replace(/[^a-zA-Z0-9_]/g, "_");
      const width = numeric(parameters.width ?? parameterDefault(DROP_PLATE_PARAMETERS, "width"), "width");
      const length = numeric(parameters.length ?? parameterDefault(DROP_PLATE_PARAMETERS, "length"), "length");
      const thickness = numeric(parameters.thickness ?? parameterDefault(DROP_PLATE_PARAMETERS, "thickness"), "thickness");
      const dynamic = parameters.dynamic === true;
      const poseAttribute = dynamic ? bodyPose(context) : "";
      const attributes = physicalAttributes(parameters, "0.28 0.34 0.42 1");
      if ([width, length, thickness].some(value => value <= 0)) throw new Error("Plate dimensions must be greater than zero");
      return { worldbodyXml: `<body name="${dynamic ? "cube_" + name : "scene_plate_" + name}"${poseAttribute}>${dynamic ? "<freejoint/>" : ""}<geom type="box" size="${width / 2} ${length / 2} ${thickness / 2}" ${attributes}/></body>`, handlesPose: dynamic };
    },
  };
  const bin: SceneAsset = {
    id: "container-bin", kind: "fixture", label: "Container bin",
    description: "Open-top container for staging scene objects and populations.",
    parameterDefinitions: CONTAINER_BIN_PARAMETERS,
    build(parameters, context) {
      const name = context.entityId.replace(/[^a-zA-Z0-9_]/g, "_");
      const width = numeric(parameters.width ?? parameterDefault(CONTAINER_BIN_PARAMETERS, "width"), "width");
      const length = numeric(parameters.length ?? parameterDefault(CONTAINER_BIN_PARAMETERS, "length"), "length");
      const height = numeric(parameters.height ?? parameterDefault(CONTAINER_BIN_PARAMETERS, "height"), "height");
      const wall = numeric(parameters.wallThickness ?? parameterDefault(CONTAINER_BIN_PARAMETERS, "wallThickness"), "wallThickness");
      if ([width, length, height, wall].some(value => value <= 0)) {
        throw new Error("Container bin dimensions must be greater than zero");
      }
      const binColor = rgba(parameters, "0.32 0.37 0.44 1");
      const binFriction = frictionTriplet(parameters);
      const floorZ = 0.006;
      const floor = `<geom name="bin_${name}_floor" type="box" pos="0 0 ${floorZ / 2}" size="${width / 2} ${length / 2} ${floorZ / 2}" rgba="${binColor}" friction="${binFriction}"/>`;
      const walls = [
        [0, -length / 2 + wall / 2, height / 2, width / 2, wall / 2, height / 2],
        [0, length / 2 - wall / 2, height / 2, width / 2, wall / 2, height / 2],
        [-width / 2 + wall / 2, 0, height / 2, wall / 2, length / 2, height / 2],
        [width / 2 - wall / 2, 0, height / 2, wall / 2, length / 2, height / 2],
      ].map((v, i) => `<geom name="bin_${name}_wall_${i}" type="box" pos="${v[0]} ${v[1]} ${v[2]}" size="${v[3]} ${v[4]} ${v[5]}" rgba="${binColor}" friction="${binFriction}"/>`).join("");
      return { worldbodyXml: `<body name="scene_bin_${name}">${floor}${walls}</body>` };
    },
  };
  return registry.register(population).register(destination).register(singlePick)
    .register(box).register(cylinder).register(workSurface).register(sphere).register(plate).register(bin);
}

/** Read-only catalog for the default example workcell. */
export function listDefaultSceneAssets() {
  return createDefaultSceneAssetRegistry().list();
}

export function getDefaultAssetParameters(assetId: string): Record<string, number> {
  const asset = createDefaultSceneAssetRegistry().get(assetId);
  if (!asset) throw new Error(`Unknown scene asset "${assetId}"`);
  return Object.fromEntries(
    (asset.parameterDefinitions ?? []).map(definition => [definition.key, definition.defaultValue]),
  );
}
