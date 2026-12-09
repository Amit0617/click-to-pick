export type TreeNodeKind = "root" | "sequence" | "selector" | "parallel" | "repeat" | "retry" | "action";
export type TreeArgument = string | number | boolean | null;

export interface BehaviorTreeNode {
  id: string;
  kind: TreeNodeKind;
  name?: string;
  args: TreeArgument[];
  whileCondition?: string;
  whileSucceedOnAbort?: boolean;
  children: BehaviorTreeNode[];
}

export interface ActionArgumentDefinition {
  name: string;
  type: "string" | "number" | "boolean" | "enum";
  unit?: string;
  required?: boolean;
  default?: string | number | boolean;
  options?: readonly string[];
}
export interface ActionDefinition {
  name: string;
  category: string;
  description: string;
  arguments: readonly ActionArgumentDefinition[];
}

const parseArgs = (source: string): TreeArgument[] => {
  const parts: string[] = [];
  let token = "", quote = "", escaped = false;
  for (const char of source) {
    if (escaped) { token += char; escaped = false; continue; }
    if (char === "\\" && quote) { token += char; escaped = true; continue; }
    if ((char === "\"" || char === "'") && (!quote || quote === char)) { quote = quote ? "" : char; token += char; continue; }
    if (char === "," && !quote) { parts.push(token.trim()); token = ""; } else token += char;
  }
  if (token.trim()) parts.push(token.trim());
  return parts.map(part => {
    if ((part.startsWith('"') && part.endsWith('"')) || (part.startsWith("'") && part.endsWith("'"))) {
      const inner = part.slice(1, -1);
      return inner.replace(/\\(["'\\])/g, "$1");
    }
    if (part === "true") return true;
    if (part === "false") return false;
    if (part === "null") return null;
    if (part !== "" && Number.isFinite(Number(part))) return Number(part);
    return part;
  });
};

const formatArg = (arg: TreeArgument): string => {
  if (typeof arg === "string") return arg.startsWith("$") ? arg : JSON.stringify(arg);
  if (arg === null) return "null";
  return String(arg);
};

export function parseMDSL(source: string): BehaviorTreeNode {
  let sequence = 0;
  const nextId = () => `node-${++sequence}`;
  const root: BehaviorTreeNode = { id: "root", kind: "root", args: [], children: [] };
  const stack: BehaviorTreeNode[] = [];
  let rootStarted = false;
  const lines = source.split(/\r?\n/);
  for (let lineNumber = 0; lineNumber < lines.length; lineNumber++) {
    const line = lines[lineNumber].trim();
    if (!line || line.startsWith("//") || line.startsWith("#")) continue;
    if (line === "}") {
      if (!stack.length) throw new Error(`Unexpected closing brace on line ${lineNumber + 1}`);
      stack.pop();
      continue;
    }
    const composite = line.match(/^(root|sequence|selector|parallel|repeat|retry)(?:\s+\[(.*?)\])?(?:\s+while\(([^)]*)\)(?:\s+then\s+(succeed|fail))?)?\s*\{$/);
    if (composite) {
      const kind = composite[1] as TreeNodeKind;
      if (kind === "root") {
        if (rootStarted || stack.length) throw new Error("MDSL must contain exactly one root node");
        rootStarted = true;
        stack.push(root);
        continue;
      }
      const parent = stack[stack.length - 1];
      if (!parent) throw new Error(`Node outside root on line ${lineNumber + 1}`);
      const node: BehaviorTreeNode = {
        id: nextId(),
        kind,
        args: composite[2] === undefined ? [] : parseArgs(composite[2]),
        whileCondition: composite[3]?.trim() || undefined,
        whileSucceedOnAbort: composite[4] === "succeed",
        children: [],
      };
      parent.children.push(node);
      stack.push(node);
      continue;
    }
    const action = line.match(/^action\s+\[(.*)\]$/);
    if (action) {
      const args = parseArgs(action[1]);
      const name = args.shift();
      if (typeof name !== "string" || !name) throw new Error(`Action name missing on line ${lineNumber + 1}`);
      const parent = stack[stack.length - 1];
      if (!parent) throw new Error(`Action outside root on line ${lineNumber + 1}`);
      parent.children.push({ id: nextId(), kind: "action", name, args, children: [] });
      continue;
    }
    throw new Error(`Unsupported MDSL syntax on line ${lineNumber + 1}: ${line}`);
  }
  if (stack.length) throw new Error("Unclosed behavior-tree block");
  if (!rootStarted) throw new Error("MDSL must contain a root block");
  if (root.children.length !== 1) throw new Error("MDSL root must contain exactly one child");
  return root;
}

export function serializeMDSL(root: BehaviorTreeNode): string {
  const render = (node: BehaviorTreeNode, depth: number): string[] => {
    const indent = "  ".repeat(depth);
    if (node.kind === "action") {
      return [`${indent}action [${[node.name ?? "", ...node.args.map(formatArg)].join(", ")}]`];
    }
    const args = node.args.length ? ` [${node.args.map(formatArg).join(", ")}]` : "";
    const guard = node.whileCondition ? ` while(${node.whileCondition})${node.whileSucceedOnAbort ? " then succeed" : ""}` : "";
    return [
      `${indent}${node.kind}${args}${guard} {`,
      ...node.children.flatMap(child => render(child, depth + 1)),
      `${indent}}`,
    ];
  };
  return render(root, 0).join("\n");
}

export function createNode(kind: TreeNodeKind, actionName?: string): BehaviorTreeNode {
  return { id: `new-${Math.random().toString(36).slice(2, 10)}`, kind, name: kind === "action" ? actionName ?? "Wait" : undefined, args: [], children: [] };
}

export function updateNode(root: BehaviorTreeNode, nodeId: string, update: (node: BehaviorTreeNode) => BehaviorTreeNode): BehaviorTreeNode {
  if (root.id === nodeId) return update(root);
  return { ...root, children: root.children.map(child => updateNode(child, nodeId, update)) };
}

export function removeNode(root: BehaviorTreeNode, nodeId: string): BehaviorTreeNode {
  return { ...root, children: root.children.filter(child => child.id !== nodeId).map(child => removeNode(child, nodeId)) };
}

export function addChild(root: BehaviorTreeNode, parentId: string, child: BehaviorTreeNode): BehaviorTreeNode {
  return updateNode(root, parentId, parent => ({ ...parent, children: [...parent.children, child] }));
}

export function moveChild(root: BehaviorTreeNode, parentId: string, from: number, to: number): BehaviorTreeNode {
  return updateNode(root, parentId, parent => {
    const children = [...parent.children];
    if (from < 0 || to < 0 || from >= children.length || to >= children.length) return parent;
    const [moved] = children.splice(from, 1);
    children.splice(to, 0, moved);
    return { ...parent, children };
  });
}
