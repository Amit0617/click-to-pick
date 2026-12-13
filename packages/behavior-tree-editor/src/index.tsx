import React, { useMemo, useRef, useState } from "react";
import { Activity, ArrowDown, ArrowUp, Braces, CircleDot, GitBranch, Layers, Plus, Trash2, X } from "lucide-react";
import type { ActionDefinition, BehaviorTreeNode, TreeArgument, TreeNodeKind } from "./model";
import { addChild, createNode, moveChild, parseMDSL, removeNode, serializeMDSL, updateNode } from "./model";
import "./styles.css";

export type { ActionDefinition, ActionArgumentDefinition, BehaviorTreeNode } from "./model";

interface BehaviorTreeEditorProps {
  value: string;
  actions: readonly ActionDefinition[];
  onChange: (definition: string) => void;
  disabled?: boolean;
  dark?: boolean;
  showSource?: boolean;
  onToggleSource?: () => void;
}

const CONTAINERS: TreeNodeKind[] = ["sequence", "selector", "parallel", "repeat", "retry"];
const KIND_LABEL: Record<TreeNodeKind, string> = {
  root: "Root", sequence: "Sequence", selector: "Selector", parallel: "Parallel",
  repeat: "Repeat", retry: "Retry", action: "Action",
};
const KIND_ICON: Record<TreeNodeKind, React.ReactNode> = {
  root: <Layers size={13}/>, sequence: <GitBranch size={13}/>, selector: <GitBranch size={13}/>,
  parallel: <Layers size={13}/>, repeat: <Activity size={13}/>, retry: <Activity size={13}/>, action: <CircleDot size={13}/>,
};

function TreeNodeView({ node, depth, selectedId, onSelect, onAdd, onRemove, onMove, disabled }: {
  node: BehaviorTreeNode; depth: number; selectedId: string; onSelect: (id: string) => void;
  onAdd: (id: string, kind: TreeNodeKind, actionName?: string) => void;
  onRemove: (id: string) => void; onMove: (parentId: string, from: number, to: number) => void; disabled: boolean;
}) {
  const [paletteOpen, setPaletteOpen] = useState(false);
  const canHaveChildren = node.kind !== "action";
  return <div className="bt-node-branch">
    <div className={`bt-node-card ${selectedId === node.id ? "selected" : ""} ${node.kind}`} style={{ marginLeft: depth * 22 }} onClick={() => onSelect(node.id)}>
      <div className="bt-node-kind">{KIND_ICON[node.kind]}<span>{KIND_LABEL[node.kind]}</span></div>
      <div className="bt-node-title">{node.kind === "action" ? node.name : KIND_LABEL[node.kind]}</div>
      {node.args.length > 0 && <div className="bt-node-args">{node.args.map((arg, i) => <span key={i}>{String(arg)}</span>)}</div>}
      {canHaveChildren && <span className="bt-node-count">{node.children.length} children</span>}
      {canHaveChildren && <button className="bt-icon-button" disabled={disabled} title="Add child" onClick={e => { e.stopPropagation(); setPaletteOpen(v => !v); }}><Plus size={13}/></button>}
    </div>
    {paletteOpen && <div className="bt-inline-palette" style={{ marginLeft: depth * 22 }}>
      {CONTAINERS.map(kind => <button key={kind} onClick={() => { onAdd(node.id, kind); setPaletteOpen(false); }}>{KIND_LABEL[kind]}</button>)}
      <button onClick={() => { onAdd(node.id, "action"); setPaletteOpen(false); }}>Action…</button>
      <button className="bt-close-palette" onClick={() => setPaletteOpen(false)}><X size={12}/></button>
    </div>}
    {node.children.map((child, index) => <div className="bt-child-row" key={child.id}>
      <div className="bt-child-controls">
        <button disabled={disabled || index === 0} title="Move up" onClick={() => onMove(node.id, index, index - 1)}><ArrowUp size={11}/></button>
        <button disabled={disabled || index === node.children.length - 1} title="Move down" onClick={() => onMove(node.id, index, index + 1)}><ArrowDown size={11}/></button>
      </div>
      <TreeNodeView node={child} depth={depth + 1} selectedId={selectedId} onSelect={onSelect} onAdd={onAdd} onRemove={onRemove} onMove={onMove} disabled={disabled}/>
    </div>)}
  </div>;
}

export function BehaviorTreeEditor({ value, actions, onChange, disabled = false, dark = true, showSource: controlledShowSource, onToggleSource }: BehaviorTreeEditorProps) {
  const parsed = useMemo(() => {
    try { return { tree: parseMDSL(value), error: null as string | null }; }
    catch (error) { return { tree: null, error: error instanceof Error ? error.message : "Unable to parse MDSL" }; }
  }, [value]);
  const [selectedId, setSelectedId] = useState("root");
  const [internalShowSource, setInternalShowSource] = useState(false);
  const showSource = controlledShowSource ?? internalShowSource;
  const toggleSource = onToggleSource ?? (() => setInternalShowSource(value => !value));
  const [actionSearch, setActionSearch] = useState("");
  const tree = parsed.tree;
  const selected = tree ? findNode(tree, selectedId) ?? tree : null;
  const selectedAction = selected?.kind === "action" ? actions.find(action => action.name === selected.name) : undefined;
  const filteredActions = actions.filter(action => `${action.name} ${action.category} ${action.description}`.toLowerCase().includes(actionSearch.toLowerCase()));

  const commit = (next: BehaviorTreeNode) => onChange(serializeMDSL(next));
  const add = (parentId: string, kind: TreeNodeKind, actionName?: string) => {
    if (!tree) return;
    if (kind === "action" && !actionName) {
      setSelectedId(parentId);
      setActionSearch("");
      if (showSource) toggleSource();
      setPendingParent(parentId);
      return;
    }
    const next = addChild(tree, parentId, createNode(kind, actionName));
    commit(next);
  };
  const [pendingParent, setPendingParent] = useState<string | null>(null);
  const updateSelectedArg = (index: number, next: TreeArgument) => {
    if (!tree || !selected) return;
    const args = [...selected.args]; args[index] = next;
    commit(updateNode(tree, selected.id, node => ({ ...node, args })));
  };
  const setAction = (name: string) => {
    if (!tree || !pendingParent) return;
    commit(addChild(tree, pendingParent, createNode("action", name)));
    setPendingParent(null);
  };
  const removeSelected = () => {
    if (!tree || !selected || selected.kind === "root") return;
    const parent = findParent(tree, selected.id);
    if (!parent) return;
    const next = removeNode(tree, selected.id);
    commit(next);
    setSelectedId(parent.id);
  };
  const actionArgs = selectedAction?.arguments ?? [];
  const sourceTextareaRef = useRef<HTMLTextAreaElement>(null);
  const sourceGutterRef = useRef<HTMLDivElement>(null);
  const [sourcePosition, setSourcePosition] = useState({ line: 1, column: 1 });
  const sourceLineCount = value.split("\\n").length;
  const updateSourcePosition = (element = sourceTextareaRef.current) => {
    if (!element) return;
    const before = element.value.slice(0, element.selectionStart);
    const lines = before.split("\\n");
    setSourcePosition({ line: lines.length, column: lines[lines.length - 1].length + 1 });
  };

  return <div className={`bt-editor ${dark ? "bt-dark" : "bt-light"}`}>
    {controlledShowSource === undefined && <div className="bt-editor-toolbar">
      <div><b>Behavior tree</b><span>{tree ? "Structured editor" : "Source needs attention"}</span></div>
      <button onClick={toggleSource}><Braces size={13}/>{showSource ? "Hide MDSL" : "MDSL source"}</button>
    </div>}
    {parsed.error && <div className="bt-parse-error">Cannot render tree: {parsed.error}. Switch to MDSL source to repair it.</div>}
    {showSource ? <div className="bt-source-editor">
      <div className="bt-source-gutter" ref={sourceGutterRef} aria-hidden="true">{Array.from({ length: sourceLineCount }, (_, index) => <span key={index}>{index + 1}</span>)}</div>
      <textarea
        ref={sourceTextareaRef}
        className="bt-source"
        spellCheck={false}
        wrap="off"
        value={value}
        disabled={disabled}
        onChange={event => { onChange(event.target.value); updateSourcePosition(event.currentTarget); }}
        onClick={event => updateSourcePosition(event.currentTarget)}
        onKeyUp={event => updateSourcePosition(event.currentTarget)}
        onSelect={event => updateSourcePosition(event.currentTarget)}
        onScroll={event => { if (sourceGutterRef.current) sourceGutterRef.current.scrollTop = event.currentTarget.scrollTop; }}
        onKeyDown={event => {
          if (event.key !== "Tab") return;
          event.preventDefault();
          const element = event.currentTarget;
          const start = element.selectionStart;
          const end = element.selectionEnd;
          const next = value.slice(0, start) + "  " + value.slice(end);
          onChange(next);
          requestAnimationFrame(() => {
            element.focus();
            element.setSelectionRange(start + 2, start + 2);
            updateSourcePosition(element);
          });
        }}
      />
      <div className="bt-source-status"><span>MDSL · UTF-8</span><span>Ln {sourcePosition.line}, Col {sourcePosition.column}</span><span>{sourceLineCount} lines</span></div>
    </div> :
      <div className="bt-editor-body">
        <div className="bt-tree-canvas">
          {tree ? <TreeNodeView node={tree} depth={0} selectedId={selectedId} onSelect={setSelectedId} onAdd={add} onRemove={id => { const n = removeNode(tree, id); commit(n); }} onMove={(parentId, from, to) => commit(moveChild(tree, parentId, from, to))} disabled={disabled}/> : <div className="bt-empty">The current definition cannot be represented in the visual editor.</div>}
        </div>
        <aside className="bt-inspector">
          <div className="bt-inspector-heading"><div><b>Inspector</b><span>{selected ? KIND_LABEL[selected.kind] : "No selection"}</span></div>{selected && selected.kind !== "root" && <button onClick={removeSelected} disabled={disabled} title="Delete node"><Trash2 size={13}/></button>}</div>
          {selected?.kind === "action" ? <>
            <label className="bt-field">Function<select value={selected.name ?? ""} disabled={disabled} onChange={e => { if (!tree) return; const def = actions.find(a => a.name === e.target.value); commit(updateNode(tree, selected.id, n => ({ ...n, name: e.target.value, args: (def?.arguments ?? []).map(arg => arg.default ?? (arg.type === "boolean" ? false : arg.type === "number" ? 0 : "")) }))); }}><option value="">Choose function</option>{actions.map(action => <option key={action.name} value={action.name}>{action.name}</option>)}</select></label>
            <p className="bt-description">{selectedAction?.description ?? "No schema registered for this function. Its existing arguments are preserved in MDSL."}</p>
            {selectedAction && actionArgs.map((arg, index) => <label className="bt-field" key={arg.name}>{arg.name}{arg.unit ? ` · ${arg.unit}` : ""}{arg.type === "boolean" ? <input type="checkbox" checked={Boolean(selected.args[index] ?? arg.default ?? false)} disabled={disabled} onChange={e => updateSelectedArg(index, e.target.checked)}/> : arg.type === "enum" ? <select value={String(selected.args[index] ?? arg.default ?? arg.options?.[0] ?? "")} disabled={disabled} onChange={e => updateSelectedArg(index, e.target.value)}>{(arg.options ?? []).map(option => <option key={option} value={option}>{option === "ground-truth" ? "Ground Truth" : option === "click-to-pick" ? "Click-to-Pick" : option === "gemini-flash-latest" ? "Gemini Vision" : option === "gemini-robotics-er-2-preview" ? "Gemini Robotics ER" : option}</option>)}</select> : <input type={arg.type === "number" ? "number" : "text"} value={String(selected.args[index] ?? arg.default ?? "")} disabled={disabled} required={arg.required} onChange={e => updateSelectedArg(index, arg.type === "number" ? Number(e.target.value) : e.target.value)}/>}</label>)}
            {selectedAction && selected.args.length > actionArgs.length && <p className="bt-description">This node contains additional arguments not described by its current schema. They are retained in the source.</p>}
          </> : selected ? <>
            <p className="bt-description">{selected.kind === "root" ? "Top-level behavior tree." : selected.kind === "repeat" ? "Repeat the child subtree the configured number of times." : selected.kind === "retry" ? "Retry the child subtree up to the configured number of attempts." : selected.kind === "selector" ? "Run children until one succeeds." : selected.kind === "parallel" ? "Tick children concurrently according to Mistreevous semantics." : "Run children in order until one fails."}</p>
            {selected.kind === "repeat" && selected.whileCondition ? <label className="bt-field">Continue while<input type="text" value={selected.whileCondition} disabled={disabled} onChange={e => { if (!tree) return; commit(updateNode(tree, selected.id, n => ({ ...n, whileCondition: e.target.value }))); }}/><small className="bt-description">The loop exits successfully when this condition becomes false.</small></label> : (selected.kind === "repeat" || selected.kind === "retry") && <label className="bt-field">Count<input type="number" min={1} step={1} value={Number(selected.args[0] ?? 1)} disabled={disabled} onChange={e => { if (!tree) return; commit(updateNode(tree, selected.id, n => ({ ...n, args: [Math.max(1, Math.round(Number(e.target.value) || 1)), ...n.args.slice(1)] }))); }}/></label>}
            {selected.kind !== "action" && <button className="bt-add-child" disabled={disabled} onClick={() => add(selected.id, "action")}> <Plus size={12}/> Add function</button>}
          </> : <p className="bt-description">Select a node to inspect it.</p>}
          {pendingParent && <div className="bt-action-picker"><div className="bt-picker-heading">Choose function <button onClick={() => setPendingParent(null)}><X size={12}/></button></div><input autoFocus placeholder="Search functions…" value={actionSearch} onChange={e => setActionSearch(e.target.value)}/><div className="bt-action-list">{filteredActions.map(action => <button key={action.name} onClick={() => setAction(action.name)}><b>{action.name}</b><small>{action.category} · {action.description}</small></button>)}</div></div>}
        </aside>
      </div>}
    {controlledShowSource === undefined && <div className="bt-editor-footer"><span>{tree ? countNodes(tree) + " nodes" : "Invalid source"}</span><span>Changes serialize to Mistreevous MDSL</span></div>}
  </div>;
}

function findNode(root: BehaviorTreeNode, id: string): BehaviorTreeNode | null {
  if (root.id === id) return root;
  for (const child of root.children) { const found = findNode(child, id); if (found) return found; }
  return null;
}
function findParent(root: BehaviorTreeNode, id: string): BehaviorTreeNode | null {
  for (const child of root.children) { if (child.id === id) return root; const found = findParent(child, id); if (found) return found; }
  return null;
}
function countNodes(root: BehaviorTreeNode): number { return 1 + root.children.reduce((sum, child) => sum + countNodes(child), 0); }
