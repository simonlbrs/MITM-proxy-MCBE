import type { DeserializedPacket } from '../../core/MitmServer.js';
import type { PlayerState } from '../../state/PlayerState.js';
import type { CropName, FoundBlock } from '../../state/WorldTracker.js';
import { BlockBreakModule } from './BlockBreakModule.js';

export interface CropFarmOptions {
  /** Délai en ticks entre deux plants : `2` = 10/s, `1` = 20/s, `0.5` = 40/s. */
  ticksBetweenBreaks: number;
  /** Rayon de récolte en blocs, mesuré depuis les pieds du joueur. */
  range: number;
  /** Cultures récoltées, parmi `availableCrops`. */
  crops: readonly CropName[];
}

/**
 * Base commune des modules de farm : casse automatiquement les plants mûrs d'une ou plusieurs cultures
 * dans un rayon sphérique réglable autour des pieds du joueur.
 *
 * Fonctionne à la fois :
 * - En mode autonome (Alt-Tab ou `.afk`) via `PlayerState` + `TakeoverManager`.
 * - En jeu au premier plan (pendant que vous marchez) en injectant `block_action` + `transaction`
 *   directement dans le paquet `player_auth_input` du client (`des.modified = true`).
 *
 * Plusieurs modules de farm peuvent être actifs ensemble : ils se partagent la même cadence,
 * car un seul module agit par paquet. Le premier module enregistré est prioritaire.
 */
export abstract class CropFarmModule extends BlockBreakModule {
  /**
   * Casses disponibles : chaque tick en ajoute `1 / ticksBetweenBreaks`, chaque plant en consomme une.
   * Sous 1 tick, plusieurs plants sont regroupés dans le `block_action` d'un même `player_auth_input`.
   */
  private breakCredit: number = 0;
  /** Cultures que ce module sait récolter. */
  public readonly availableCrops: readonly CropName[];
  private options: CropFarmOptions;

  /**
   * @param name  Nom utilisé par `.toggle <nom>`.
   * @param crops Blocs Bedrock ciblés (sans `minecraft:`).
   * @param label Nom affiché dans la description (ex: `carottes`).
   */
  protected constructor(name: string, crops: readonly CropName[], label: string) {
    super(name, `Farm ${label}`);
    this.availableCrops = crops;
    this.options = { ticksBetweenBreaks: 0.5, range: 4.5, crops };
  }

  public getOptions(): CropFarmOptions {
    return this.options;
  }

  /** Change les réglages du module, pris en compte dès le tick suivant s'il est actif. */
  public configure(options: Partial<CropFarmOptions>): void {
    this.options = { ...this.options, ...options };
  }

  public override onEnable(): void {
    this.breakCredit = 0;
    this.resetTracking();

    const matureIds = this.getTargetIds('mature');
    const feet = this.getFeetPosition(this.state);
    const nearby = this.mitm.world.findBlocksInRadius(
      feet,
      this.options.range,
      this.getTargetIds('all')
    );
    const matureCount = nearby.filter((block) => matureIds.has(block.runtimeId)).length;
    const subChunks = this.mitm.world.getSubChunkCount();

    this.sendLocalMessage(
      `§aActivé (rayon ${this.options.range} blocs). §7${matureCount} plant(s) mûr(s) sur ${nearby.length} autour de vos pieds §8(${subChunks} subchunks en cache).`
    );
  }

  public override onDisable(): void {
    this.reportResults();
  }

  public override onTick(_tick: bigint, state: PlayerState): void {
    if (!state.isInitialized) return;

    const breaksPerTick = 1 / this.options.ticksBetweenBreaks;
    this.breakCredit = Math.min(this.breakCredit + breaksPerTick, 1 + breaksPerTick);

    const now = Date.now();
    this.verifySent(now);

    // Au premier plan, l'action est ajoutée au prochain `player_auth_input` du client (voir `onServerbound`)
    if (this.mitm.takeover.isAutonomous) {
      // Un autre module a déjà réservé la casse de ce tick
      if (state.hasPendingBlockAction()) return;

      const targets = this.findNextTargets(state, now);
      const target = targets[0];
      if (!target) return;

      this.sendAutonomous(state, target, this.buildBlockActions(targets), true);
      this.markBroken(targets, now);
    }
  }

  public override onServerbound(
    name: string,
    params: Record<string, any>,
    des: DeserializedPacket
  ): void {
    if (name !== 'player_auth_input' || des.canceled || this.mitm.takeover.isAutonomous) {
      return;
    }

    if (this.isPacketBusy(params)) return;

    const now = Date.now();
    const targets = this.findNextTargets(this.state, now);
    const target = targets[0];
    if (!target) return;

    this.sendForeground(params, des, target, this.buildBlockActions(targets), true);
    this.markBroken(targets, now);
  }

  /** `block_runtime_id` de toutes les cultures ciblées par ce module. */
  protected getTargetIds(stage: 'all' | 'mature'): ReadonlySet<number> {
    const ids = new Set<number>();
    for (const crop of this.options.crops) {
      for (const id of this.mitm.world.getCropRuntimeIds(crop)[stage]) {
        ids.add(id);
      }
    }
    return ids;
  }

  /** Plants mûrs les plus proches des pieds du joueur, hors coordonnées en cooldown (un paquet au maximum). */
  private findNextTargets(state: PlayerState, now: number): FoundBlock[] {
    const maxPerPacket = Math.ceil(1 / this.options.ticksBetweenBreaks);
    const limit = Math.min(Math.floor(this.breakCredit + 1e-9), maxPerPacket);
    if (limit < 1) return [];

    const candidates = this.mitm.world.findBlocksInRadius(
      this.getFeetPosition(state),
      this.options.range,
      this.getTargetIds('mature')
    );

    return this.pickTargets(candidates, limit, now);
  }

  /** Choisit au plus `limit` plants parmi `candidates`, déjà triés du plus proche au plus éloigné. */
  protected pickTargets(candidates: readonly FoundBlock[], limit: number, now: number): FoundBlock[] {
    return candidates.filter((block) => !this.isAwaitingServer(block, now)).slice(0, limit);
  }

  private markBroken(targets: readonly FoundBlock[], now: number): void {
    this.breakCredit = Math.max(0, this.breakCredit - targets.length);
    this.recordSent(targets, now);
  }
}
