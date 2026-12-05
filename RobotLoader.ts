/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
*/


import { MujocoModule } from "./types";

/**
 * RobotLoader
 * Handles fetching robot XML files and their dependencies (meshes, textures) from remote URLs.
 * It writes these files into MuJoCo's in-memory virtual filesystem so the C++ engine can read them.
 */
export class RobotLoader {
    private mujoco: MujocoModule;

    constructor(mujocoInstance: MujocoModule) {
        this.mujoco = mujocoInstance;
    }

    /**
     * Main entry point. Downloads the main scene XML and recursively finds/downloads all included files.
     * @param onProgress Optional callback to report loading progress string.
     */
    async load(robotId: string, sceneFile: string, onProgress?: (msg: string) => void, sceneOverride?: string): Promise<{ isDouble: boolean, isStacking: boolean }> {
        // Recreate the virtual filesystem for a clean model load.
        try { this.mujoco.FS.unmount('/working'); } catch { /* ignore */ }
        try { this.mujoco.FS.mkdir('/working'); } catch { /* ignore */ }

        const isDouble = false;
        const isStacking = robotId === 'franka_panda_stack';
        const currentRobotId = isStacking ? 'franka_emika_panda' : robotId;
        const baseUrl = `https://raw.githubusercontent.com/google-deepmind/mujoco_menagerie/main/${currentRobotId}/`;
        const downloaded = new Set<string>();
        const parser = new DOMParser();

        const ensureParentDirectory = (fname: string) => {
            const parts = fname.split('/');
            parts.pop();
            let path = '/working';
            for (const part of parts) {
                path += '/' + part;
                try { this.mujoco.FS.mkdir(path); } catch { /* directory already exists */ }
            }
        };

        const fetchAndWrite = async (fname: string) => {
            onProgress?.(`Downloading ${fname}...`);
            const response = await fetch(baseUrl + fname);
            if (!response.ok) {
                throw new Error(`Failed to download robot asset "${fname}": ${response.status} ${response.statusText}`);
            }

            ensureParentDirectory(fname);
            if (fname.endsWith('.xml')) {
                let xml = await response.text();
                xml = this.patchSingleRobot(fname, sceneFile, isStacking, xml);
                this.mujoco.FS.writeFile(`/working/${fname}`, xml);
                return xml;
            }

            const bytes = new Uint8Array(await response.arrayBuffer());
            this.mujoco.FS.writeFile(`/working/${fname}`, bytes);
            return null;
        };

        // Fetch the root scene first. Its XML defines the dependency graph and can
        // be inspected immediately, before the larger mesh/texture downloads begin.
        downloaded.add(sceneFile);
        onProgress?.(`Loading scene ${sceneFile}...`);
        let rootXml: string | null;
        if (sceneOverride !== undefined) {
            // User-authored MJCF already contains the demo additions from the
            // previously loaded scene. Do not inject them a second time.
            onProgress?.(`Applying edited scene ${sceneFile}...`);
            ensureParentDirectory(sceneFile);
            this.mujoco.FS.writeFile(`/working/${sceneFile}`, sceneOverride);
            rootXml = sceneOverride;
        } else {
            rootXml = await fetchAndWrite(sceneFile);
        }
        if (rootXml === null) throw new Error(`Scene file "${sceneFile}" did not contain XML.`);

        let queue: string[] = [];
        this.scanDependencies(rootXml, sceneFile, parser, downloaded, queue);

        // XML dependencies can introduce additional XML and mesh dependencies.
        // Download each discovered wave concurrently; the root scene always wins
        // the first network request, while OBJ/STL/texture assets fan out in parallel.
        const concurrency = 8;
        while (queue.length > 0) {
            const batch: string[] = [];
            while (queue.length > 0 && batch.length < concurrency) {
                const fname = queue.shift()!;
                if (downloaded.has(fname)) continue;
                downloaded.add(fname);
                batch.push(fname);
            }
            if (batch.length === 0) continue;

            const results = await Promise.all(batch.map(async fname => ({
                fname,
                xml: await fetchAndWrite(fname),
            })));

            const discovered: string[] = [];
            for (const result of results) {
                if (result.xml !== null) {
                    this.scanDependencies(result.xml, result.fname, parser, downloaded, discovered);
                }
            }
            queue.push(...discovered.filter((fname, index) =>
                !downloaded.has(fname) && discovered.indexOf(fname) === index
            ));
        }

        onProgress?.('Compiling MuJoCo scene...');
        return { isDouble, isStacking };
    }

    // Modifies the standard XMLs to add our specific demo objects (cubes, trays)
    private patchSingleRobot(fname: string, sceneFile: string, isStacking: boolean, text: string): string {
        if (fname === sceneFile) {
            // Ensure impratio="10" and elliptic cone for reliable slip resistance across all manipulation tasks
            const optionMatch = /<option\b([^>]*?)(\s*\/?)>/.exec(text);
            if (optionMatch) {
                let attributes = optionMatch[1];
                if (!/\bimpratio\s*=/.test(attributes)) attributes += ' impratio="10"';
                if (!/\bcone\s*=/.test(attributes)) attributes += ' cone="elliptic"';
                text = text.replace(optionMatch[0], `<option${attributes}${optionMatch[2]}>`);
            } else {
                text = text.replace(/(<mujoco[^>]*>)/, '$1\n  <option cone="elliptic" impratio="10"/>');
            }

            let injection = '';
            if (isStacking) {
                const colors = [
                    '0.8 0.1 0.1 1', // Red
                    '0.0 0.8 0.8 1', // Cyan (Changed from Blue)
                    '0.1 0.8 0.1 1', // Green
                    '0.8 0.8 0.1 1'  // Yellow
                ];
                
                const positions: {x: number, y: number}[] = [];
                
                // Inject 20 cubes for stacking demo
                for (let i = 0; i < 20; i++) {
                    let x = 0;
                    let y = 0;
                    let valid = false;
                    let attempts = 0;
                    
                    while (!valid && attempts < 200) {
                        const minR = 0.35;
                        const maxR = 0.8;
                        const r = Math.sqrt(Math.random() * (maxR*maxR - minR*minR) + minR*minR);
                        const theta = Math.random() * 2 * Math.PI;
                        
                        x = r * Math.cos(theta);
                        y = r * Math.sin(theta);
                        
                        valid = true;
                        
                        // Avoid stack base (0.6, 0) which is now larger (0.1 half-extent = 0.2 width)
                        // Use 0.35 radius to be safe
                        const distStack = Math.sqrt((x - 0.6)**2 + (y - 0)**2);
                        if (distStack < 0.35) valid = false;

                        // Avoid other cubes
                        if (valid) {
                            for (const p of positions) {
                                const d2 = (p.x - x)**2 + (p.y - y)**2;
                                if (d2 < 0.004) { // ~6.3cm separation
                                    valid = false; 
                                    break; 
                                }
                            }
                        }
                        attempts++;
                    }

                    if (valid) {
                        positions.push({x, y});
                        const color = colors[i % 4];
                        injection += `<body name="cube${i}" pos="${x.toFixed(3)} ${y.toFixed(3)} 0.02"><freejoint/><geom type="box" size="0.02 0.02 0.02" rgba="${color}" mass="0.05" friction="1.5 0.3 0.1" solref="0.01 1" solimp="0.95 0.99 0.001 0.5 2" condim="4"/></body>`;
                    }
                }
                // Increased stack_base size from 0.05 to 0.1 (2x width/length) - now 20cm x 20cm tray
                injection += `<body name="stack_base" pos="0.6 0 0.0"><geom type="box" size="0.1 0.1 0.005" rgba="0.3 0.3 0.3 1"/></body>`;
            } else {
                 // Inject single cube and tray
                 // Tray size doubled from 0.08 to 0.16. Walls adjusted accordingly.
                injection = `<body name="cube" pos="0.4 -0.1 0.04"><freejoint/><geom type="box" size="0.02 0.02 0.02" rgba="1 0 0 1" mass="0.05" friction="2 0.3 0.1" solref="0.01 1" solimp="0.95 0.99 0.001 0.5 2" condim="4"/></body><body name="tray" pos="0.4 0.2 0.0"><geom type="box" size="0.16 0.16 0.005" pos="0 0 0.005" rgba="0.8 0.8 0.8 1"/><geom type="box" size="0.16 0.005 0.02" pos="0 0.16 0.02" rgba="0.8 0.8 0.8 1"/><geom type="box" size="0.005 0.16 0.02" pos="-0.16 0 0.02" rgba="0.8 0.8 0.8 1"/></body>`;
            }
            text = text.replace('</worldbody>', injection + '</worldbody>');
        }

        // 2. Franka Panda specific patches:
        //    a. Inject dedicated TCP site at the gripper center
        //    b. Standardize gripper actuator name to 'gripper' and boost PD stiffness Kp from 100 to 1200 N/m
        //       (original biasprm="0 -100 -10" produces only ~1.5N clamp force, causing severe slipping;
        //        tuned biasprm="0 -1200 -50" produces ~24N clamp force with solid grip)
        //    c. Patch fingertip pad collision geoms with high friction (1.8), priority="1", condim="4", and solimp/solref
        if (fname.endsWith('panda.xml')) {
            // TCP site
            text = text.replace(/(<body[^>]*name=["']hand["'][^>]*>)/, '$1<site name="tcp" pos="0 0 0.10" size="0.01" rgba="1 0 0 0.5" group="1"/>');

            // Gripper actuator: boost PD stiffness (Kp = 1200, Kd = 50)
            // ctrl = 255 -> length = 0.04m (open): gainprm = 0.04 * 1200 / 255 = 0.1882352941
            // ctrl = 0   -> length = 0.00m (closed)
            text = text.replace(
                /<general\b(?=[^>]*\bclass=["']panda["'])(?=[^>]*\bname=["']actuator8["'])[^>]*\/>/,
                '<general class="panda" name="gripper" tendon="split" forcerange="-100 100" ctrlrange="0 255" gainprm="0.1882352941 0 0" biasprm="0 -1200 -50"/>'
            );
            // Fallback in case attribute order differs in upstream XML
            if (!text.includes('name="gripper"')) {
                text = text.replace(/name=["']actuator8["']/, 'name="gripper"');
            }

            // High-friction fingertip pads with priority="1" so gripper contact properties override default soft object geoms
            text = text.replace(
                /(<default class=["']fingertip_pad_collision_[1-5]["']>\s*<geom\b)([^>]*?)(\s*\/?>)/g,
                (_match, geomStart: string, attributes: string, closing: string) => {
                    const padAttributes = attributes.replace(
                        /\s+(?:friction|solimp|solref|priority|condim)=["'][^"']*["']/g,
                        ''
                    );
                    return `${geomStart}${padAttributes} friction="1.8 0.05 0.001" solimp="0.95 0.99 0.001" solref="0.004 1" priority="1" condim="4"${closing}`;
                }
            );
        }
        return text;
    }

    // Finds all files referenced in the XML so we can download them too
    private scanDependencies(xmlString: string, currentFile: string, parser: DOMParser, downloaded: Set<string>, queue: string[]) {
        const xmlDoc = parser.parseFromString(xmlString, 'text/xml');
        
        // Check if the XML defines specific directories for assets
        const compiler = xmlDoc.querySelector('compiler');
        const meshDir = compiler?.getAttribute('meshdir') || '';
        const textureDir = compiler?.getAttribute('texturedir') || '';
        
        // Calculate relative path of current file
        const currentDir = currentFile.includes('/') ? currentFile.substring(0, currentFile.lastIndexOf('/') + 1) : '';

        // Find all elements with a 'file' attribute
        xmlDoc.querySelectorAll('[file]').forEach(el => {
            const fileAttr = el.getAttribute('file');
            if (!fileAttr) return;
            
            // Prepend appropriate directory based on tag type
            let prefix = '';
            if (el.tagName.toLowerCase() === 'mesh') {
                prefix = meshDir ? meshDir + '/' : '';
            } else if (['texture', 'hfield'].includes(el.tagName.toLowerCase())) {
                prefix = textureDir ? textureDir + '/' : '';
            }
            
            // Normalize path (resolve '..' and '.')
            let fullPath = (currentDir + prefix + fileAttr).replace(/\/\//g, '/');
            const parts = fullPath.split('/');
            const norm: string[] = [];
            for (const p of parts) { if (p === '..') norm.pop(); else if (p !== '.') norm.push(p); }
            fullPath = norm.join('/');
            
            // Add to queue if we haven't seen it yet
            if (!downloaded.has(fullPath)) queue.push(fullPath);
        });
    }
}
