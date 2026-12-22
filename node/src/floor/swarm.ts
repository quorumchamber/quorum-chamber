// The toy chamber's floor. This machine keeps the words, the context and the router; the seats, the paying and the checking
// are the pool's.
import {
  copyState, ffn, freshState, fromBytes, step, toBytes,
  type ExpertWeights, type Floor, type State, type StepTrace, type ToyShape,
} from '../model/toy.ts';
import { SeatPool, type PoolOptions, type Wire } from './pool.ts';

export { Caught, discover, type Replica, type SwarmEvent } from './pool.ts';

const wire = (s: ToyShape): Wire<ExpertWeights> => ({
  ask: ([{ seats, x }]) => ({ headers: { 'content-type': 'application/json' }, body: JSON.stringify({ seats, x: Buffer.from(toBytes(x)).toString('base64') }) }),
  read: async (res) => fromBytes(Buffer.from(((await res.json()) as { out?: string }).out ?? '', 'base64'), s.hidden),
  copy: (weights, _seat, x) => ffn(weights, x, s.hidden, s.inter),
});

export type SwarmOptions = Omit<PoolOptions<ExpertWeights>, 'wire'> & { shape: ToyShape; floor: Floor };

export class Swarm extends SeatPool<ExpertWeights> {
  private readonly floor: Floor;
  private readonly shape: ToyShape;

  constructor({ shape, floor, ...o }: SwarmOptions) {
    super({ ...o, wire: wire(shape) });
    this.floor = floor;
    this.shape = shape;
  }

  generate(prompt: number[], n: number, onStep?: (t: StepTrace, i: number, ms: number) => void) {
    let state: State = freshState(this.shape);
    return this.drive(prompt, n, {
      step: ([token]) => step(this.floor, state, token, this.experts),
      mark: () => copyState(state),
      back: (to: State) => { state = copyState(to); },
    }, onStep);
  }
}
