import { BehaviourTree, State } from "mistreevous";

/**
 * Thin adapter around Mistreevous.
 *
 * The runner deliberately knows nothing about MuJoCo, Three.js, IK, or grippers.
 * Robotics actions are supplied by the caller as an agent object. Long-running
 * actions should return State.RUNNING until their operation completes.
 */
export class BehaviorTreeRunner {
  private readonly tree: BehaviourTree;

  constructor(definition: string, agent: object) {
    this.tree = new BehaviourTree(definition, agent);
  }

  /** Advance the tree once. Call from the simulation's update loop. */
  tick(): State {
    this.tree.step();
    return this.tree.getState();
  }

  get state(): State {
    return this.tree.getState();
  }

  get isRunning(): boolean {
    return this.tree.isRunning();
  }

  /** Node-level state is exposed for the future execution/diagnostics panel. */
  getNodeDetails() {
    return this.tree.getTreeNodeDetails();
  }

  /**
   * Reset the tree to READY.
   *
   * This resets Mistreevous state only. Action implementations remain
   * responsible for cancelling any external motion or asynchronous work.
   */
  reset(): void {
    this.tree.reset();
  }
}
