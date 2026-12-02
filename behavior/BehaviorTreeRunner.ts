import { BehaviourTree, State } from "mistreevous";
import type { Agent, BehaviourTreeOptions } from "mistreevous";

export type BehaviourTreeStateListener =
  NonNullable<BehaviourTreeOptions["onNodeStateChange"]>;

/**
 * Thin adapter around Mistreevous.
 *
 * The runner deliberately knows nothing about MuJoCo, Three.js, IK, or grippers.
 * Robotics actions are supplied by the caller as an agent object. Long-running
 * actions should return State.RUNNING until their operation completes.
 */
export class BehaviorTreeRunner {
  private readonly tree: BehaviourTree;
  private deltaSeconds = 1 / 60;

  constructor(
    definition: string,
    agent: Agent,
    onNodeStateChange?: BehaviourTreeStateListener,
  ) {
    this.tree = new BehaviourTree(definition, agent, {
      getDeltaTime: () => this.deltaSeconds,
      onNodeStateChange,
    });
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

  /** Node-level state is exposed for the execution/diagnostics panel. */
  getNodeDetails() {
    return this.tree.getTreeNodeDetails();
  }

  /**
   * Reset Mistreevous state only. Action implementations remain responsible
   * for cancelling any external motion or asynchronous work they started.
   */
  reset(): void {
    this.tree.reset();
  }
}
