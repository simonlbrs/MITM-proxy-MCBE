import type { DeserializedPacket } from '../../core/MitmServer.js';
import type { BlockActionEntry, PlayerState } from '../../state/PlayerState.js';
import { MINING_LABELS, type FoundBlock, type MiningTarget } from '../../state/WorldTracker.js';
import { BlockBreakModule } from './BlockBreakModule.js';

export interface MiningOptions {
  /** Vitesse de minage. À 20, chaque `player_auth_input` commence et termine un bloc. */
  blocksPerSecond: number;
  /** Rayon de minage en blocs, mesuré depuis les yeux du joueur. */
  range: number;
  /** Minerais et blocs à casser, parmi `availableTargets`. */
  targets: readonly MiningTarget[];
}

/** Cible proposée dans l'interface. */
export interface MiningTargetChoice {
  id: MiningTarget;
  label: string;
  /** Couleur de la pastille. Inutile pour les cibles par défaut, connues de l'interface. */
  color?: string;
}

const DEFAULT_TARGETS = Object.entries(MINING_LABELS).map(([id, label]) => ({ id: id as MiningTarget, label }));

interface MiningStep {
  block: FoundBlock;
  actions: BlockActionEntry[];
  breaksBlock: boolean;
}

/**
 * Mine un par un les blocs choisis, du plus proche au plus éloigné. Par défaut, les minerais et les blocs
 * ajoutés par le serveur ; une sous-classe peut fournir sa propre liste.
 *
 * Tous les blocs à portée sont visés, même enfouis. Le bloc sous les pieds du joueur n'est jamais cassé.
 */
export class MiningModule extends BlockBreakModule {
  /** Un bloc refusé (protégé, incassable...) est laissé de côté pour ne pas bloquer les suivants. */
  private static readonly REFUSED_PAUSE_MS = 30_000;

  public readonly availableTargets: readonly MiningTargetChoice[];
  private options: MiningOptions;
  private current: { block: FoundBlock; face: number; finishAt: number } | null = null;
  /** Horloge du module en ticks, et moment où le prochain bloc peut commencer (valeurs décimales permises). */
  private clock: number = 0;
  private nextStartAt: number = 0;
  private readonly refusedUntil: Map<string, number> = new Map();

  constructor(
    name: string = 'mining',
    description: string = 'Mine les minerais et les blocs ajoutés par le serveur',
    targets: readonly MiningTargetChoice[] = DEFAULT_TARGETS
  ) {
    super(name, description);
    this.availableTargets = targets;
    this.options = { blocksPerSecond: 2, range: 5, targets: targets.map((target) => target.id) };
  }

  public getOptions(): MiningOptions {
    return this.options;
  }

  /** Change les réglages du module, pris en compte dès le bloc suivant s'il est actif. */
  public configure(options: Partial<MiningOptions>): void {
    this.options = { ...this.options, ...options };
  }

  public override onEnable(): void {
    this.current = null;
    this.clock = 0;
    this.nextStartAt = 0;
    this.refusedUntil.clear();
    this.resetTracking();

    if (!this.mitm.world.canIdentifyBlocks()) {
      this.sendLocalMessage('§cImpossible de reconnaître les blocs de ce serveur : le module ne cassera rien.');
      return;
    }
    const count = this.findTargets(this.state, Date.now()).length;
    this.sendLocalMessage(
      `§aActivé (rayon ${this.options.range} blocs, ${this.options.blocksPerSecond} blocs/s). §7${count} bloc(s) à miner autour de vous.`
    );
  }

  public override onDisable(): void {
    this.current = null;
    this.reportResults();
  }

  public override onTick(_tick: bigint, state: PlayerState): void {
    if (!state.isInitialized) return;

    this.clock += 1;
    this.verifySent(Date.now());

    // Au premier plan, l'action est ajoutée au prochain `player_auth_input` du client (voir `onServerbound`)
    if (!this.mitm.takeover.isAutonomous || state.hasPendingBlockAction()) return;

    const step = this.nextStep(state);
    if (step) this.sendAutonomous(state, step.block, step.actions, step.breaksBlock);
  }

  public override onServerbound(
    name: string,
    params: Record<string, any>,
    des: DeserializedPacket
  ): void {
    if (name !== 'player_auth_input' || des.canceled || this.mitm.takeover.isAutonomous) return;
    if (this.isPacketBusy(params)) return;

    const step = this.nextStep(this.state);
    if (step) this.sendForeground(params, des, step.block, step.actions, step.breaksBlock);
  }

  protected override onRefused(block: FoundBlock, now: number): void {
    this.refusedUntil.set(this.getBlockKey(block), now + MiningModule.REFUSED_PAUSE_MS);
  }

  /** Commence un bloc, termine celui en cours, ou les deux à la fois aux vitesses les plus élevées. */
  private nextStep(state: PlayerState): MiningStep | null {
    const now = Date.now();

    if (this.current && !this.refreshBlock(state, this.current.block)) {
      const { block, face } = this.current;
      this.current = null;
      return { block, actions: [this.buildBlockAction('abort_break', block, face)], breaksBlock: false };
    }

    const actions: BlockActionEntry[] = [];
    if (!this.current) {
      if (this.clock < this.nextStartAt - 1e-9) return null;
      const next = this.findTargets(state, now)[0];
      if (!next) return null;
      const nextFace = this.mitm.world.findExposedFace(next, state.position) ?? 1;

      // Rattrape la fraction de tick perdue par l'arrondi, sans accumuler de retard après une pause
      const startAt = Math.max(this.nextStartAt, this.clock - 1);
      const ticksPerBlock = 20 / this.options.blocksPerSecond;
      this.current = { block: next, face: nextFace, finishAt: startAt + ticksPerBlock - 1 };
      this.nextStartAt = startAt + ticksPerBlock;
      actions.push(this.buildBlockAction('start_break', next, nextFace));
    }

    const { block, face, finishAt } = this.current;
    const breaksBlock = this.clock >= finishAt - 1e-9;
    if (breaksBlock) {
      this.current = null;
      this.recordSent([block], now);
      actions.push(
        this.buildBlockAction('predict_break', block, face),
        this.buildBlockAction('stop_break', block, face)
      );
    }
    return actions.length > 0 ? { block, actions, breaksBlock } : null;
  }

  /**
   * Met à jour l'ID du bloc en cours (un minerai de redstone s'allume quand on le frappe).
   * Retourne `false` si le bloc n'est plus à miner ou si le joueur s'est éloigné.
   */
  private refreshBlock(state: PlayerState, block: FoundBlock): boolean {
    const world = this.mitm.world;
    const runtimeId = world.getBlockRuntimeId(block.x, block.y, block.z);
    if (runtimeId === undefined || !world.createMiningFilter(this.options.targets).has(runtimeId)) return false;

    block.runtimeId = runtimeId;
    const { x, y, z } = state.position;
    return Math.hypot(block.x + 0.5 - x, block.y + 0.5 - y, block.z + 0.5 - z) <= this.options.range;
  }

  /** Blocs à miner à portée, du plus proche au plus éloigné. */
  private findTargets(state: PlayerState, now: number): FoundBlock[] {
    const world = this.mitm.world;
    if (!world.canIdentifyBlocks()) return [];

    const feet = this.getFeetPosition(state);
    const footingY = Math.floor(feet.y - 0.1);
    const blocks = world.findBlocksInRadius(
      state.position,
      this.options.range,
      world.createMiningFilter(this.options.targets)
    );

    return blocks.filter((block) => {
      const isFooting =
        block.y === footingY && block.x === Math.floor(feet.x) && block.z === Math.floor(feet.z);
      const refused = (this.refusedUntil.get(this.getBlockKey(block)) ?? 0) > now;
      return !isFooting && !refused && !this.isAwaitingServer(block, now);
    });
  }
}
