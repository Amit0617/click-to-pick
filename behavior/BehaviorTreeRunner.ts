import { BehaviourTree, State } from "mistreevous";
import type { BehaviourTreeOptions } from "mistreevous";

export type BehaviourTreeStateListener =
  NonNullable<BehaviourTreeOptions["onNodeStateChange"]>;

type MistreevousAgent = ConstructorParameters<typeof BehaviourTree>[1];

/**
 * Thin adapter around Mistreevous.
 *
 * The runner deliberately knows nothing about MuJoCo, Three.js, IK, or grippers.
 * Robotics actions are supplied by the caller as an agent object.
 */
export class BehaviorTreeRunner {
  private tree: BehaviourTree;
  private deltaSeconds = 1 / 60;

  constructor(
    definition: string,
    private readonly agent: object,
    private readonly onNodeStateChange?: BehaviourTreeStateListener,
  ) {
    this.tree = this.createTree(definition);
  }

  private createTree(definition: string): BehaviourTree {
    return new BehaviourTree(definition, this.agent as MistreevousAgent, {
      getDeltaTime: () => this.deltaSeconds,
      onNodeStateChange: this.onNodeStateChange,
    });
  }

  /** Replace the loaded workflow. Active actions must be cancelled by the caller first. */
  load(definition: string): void {
    // Parse and validate the replacement before disturbing the active tree.
    // A malformed editor draft must not destroy the last valid workflow.
    const replacement = this.createTree(definition);
    this.tree.reset();
    this.tree = replacement;
  }

  /** Advance the tree once using the simulation's elapsed time in seconds. */
  tick(deltaSeconds = 1 / 60): State {
    this.deltaSeconds = Math.max(0, deltaSeconds);
    this.tree.step();
    return this.tree.getState();
  }

  get state(): State {
    return this.tree.getState();
  }

  get isRunning(): boolean {
    return this.tree.isRunning();
  }

  getNodeDetails() {
    return this.tree.getTreeNodeDetails();
  }

  /** Resets tree state only; active robotics operations must also be cancelled. */
  reset(): void {
    this.tree.reset();
  }
}
