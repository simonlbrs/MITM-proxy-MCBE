import type { Vec3 } from 'vec3';
import type { DeserializedPacket } from '../../core/MitmServer.js';
import type { BlockActionEntry, PlayerState } from '../../state/PlayerState.js';
import type { FoundBlock } from '../../state/WorldTracker.js';
import { BotModule } from '../BotModule.js';

/**
 * Base des modules qui cassent des blocs : envoi de la casse au premier plan (dans le `player_auth_input`
 * du client) ou en mode autonome, puis vérification de la réponse du serveur.
 */
export abstract class BlockBreakModule extends BotModule {
  /** `PlayerState.position` est au niveau des yeux : décalage vertical jusqu'aux pieds. */
  private static readonly EYE_HEIGHT = 1.62;
  /** Délai par coordonnée en attendant la confirmation `update_block` du serveur. */
  private static readonly VERIFY_DELAY_MS = 600;

  /** Casses envoyées, puis vérifiées dans le cache du monde une fois le délai écoulé. */
  private sentCount: number = 0;
  private acceptedCount: number = 0;
  private refusedCount: number = 0;
  private readonly awaiting: Map<string, { block: FoundBlock; expiresAt: number }> = new Map();

  protected resetTracking(): void {
    this.sentCount = 0;
    this.acceptedCount = 0;
    this.refusedCount = 0;
    this.awaiting.clear();
  }

  protected reportResults(): void {
    const pending = this.awaiting.size;
    this.awaiting.clear();
    this.sendLocalMessage(
      `§cDésactivé. §7Envoyés : §f${this.sentCount} §7| Acceptés : §a${this.acceptedCount} §7| Refusés : §c${this.refusedCount} §7| Non vérifiés : §f${pending}`
    );
  }

  protected isAwaitingServer(block: FoundBlock, now: number): boolean {
    const entry = this.awaiting.get(this.getBlockKey(block));
    return entry !== undefined && now < entry.expiresAt;
  }

  protected recordSent(blocks: readonly FoundBlock[], now: number): void {
    for (const block of blocks) {
      this.awaiting.set(this.getBlockKey(block), {
        block,
        expiresAt: now + BlockBreakModule.VERIFY_DELAY_MS
      });
      this.sentCount += 1;
    }
  }

  /**
   * Vérifie les casses dont le délai est écoulé. Si le bloc est toujours dans le cache,
   * le serveur a refusé la casse (ou n'a pas répondu à temps).
   */
  protected verifySent(now: number): void {
    for (const [key, { block, expiresAt }] of this.awaiting) {
      if (now < expiresAt) continue;

      this.awaiting.delete(key);
      if (this.mitm.world.getBlockRuntimeId(block.x, block.y, block.z) === block.runtimeId) {
        this.refusedCount += 1;
        this.onRefused(block, now);
      } else {
        this.acceptedCount += 1;
      }
    }
  }

  /** Appelé quand le serveur n'a pas accepté la casse d'un bloc. */
  protected onRefused(_block: FoundBlock, _now: number): void {}

  /** Le paquet porte déjà une interaction manuelle ou l'action d'un autre module : ne jamais l'écraser. */
  protected isPacketBusy(params: Record<string, any>): boolean {
    return Boolean(params.transaction) || (Array.isArray(params.block_action) && params.block_action.length > 0);
  }

  protected buildBlockActions(blocks: readonly FoundBlock[]): BlockActionEntry[] {
    return blocks.flatMap((block) =>
      ['start_break', 'predict_break', 'stop_break'].map((action) => this.buildBlockAction(action, block))
    );
  }

  protected buildBlockAction(action: string, { x, y, z }: FoundBlock, face: number = 1): BlockActionEntry {
    return { action, position: { x, y, z }, face };
  }

  /** Mode autonome (Alt-Tab / .afk) : prépare l'action dans `PlayerState` avant l'envoi de `TakeoverManager`. */
  protected sendAutonomous(
    state: PlayerState,
    target: FoundBlock,
    actions: readonly BlockActionEntry[],
    breaksBlock: boolean
  ): void {
    const { yaw, pitch } = this.computeLookAngles(state, target);
    state.setRotation(yaw, pitch);
    for (const action of actions) state.queueBlockAction(action);
    if (breaksBlock) state.setPendingTransaction(this.buildBreakTransaction(state, target, actions[0]?.face));
  }

  /** Premier plan : ajoute l'action au `player_auth_input` du client. */
  protected sendForeground(
    params: Record<string, any>,
    des: DeserializedPacket,
    target: FoundBlock,
    actions: readonly BlockActionEntry[],
    breaksBlock: boolean
  ): void {
    const { yaw, pitch } = this.computeLookAngles(this.state, target);
    params.yaw = yaw;
    params.head_yaw = yaw;
    params.pitch = pitch;
    params.interact_rotation = { x: pitch, z: yaw };
    params.block_action = actions;

    const flags = ['block_action'];
    if (breaksBlock) {
      params.transaction = this.buildBreakTransaction(this.state, target, actions[0]?.face);
      flags.push('item_interact');
    }
    for (const flag of flags) {
      if (Array.isArray(params.input_data)) {
        if (!params.input_data.includes(flag)) params.input_data.push(flag);
      } else if (params.input_data && typeof params.input_data === 'object') {
        params.input_data[flag] = true;
      }
    }

    // Indique au passthrough brut de re-sérialiser uniquement ce paquet modifié
    des.modified = true;
  }

  /** Position des pieds du joueur. */
  protected getFeetPosition(state: PlayerState): Vec3 {
    return state.position.offset(0, -BlockBreakModule.EYE_HEIGHT, 0);
  }

  protected getBlockKey(block: FoundBlock): string {
    return `${block.x},${block.y},${block.z}`;
  }

  private computeLookAngles(
    state: PlayerState,
    target: FoundBlock
  ): { yaw: number; pitch: number } {
    const dx = target.x + 0.5 - state.position.x;
    const dy = target.y + 0.25 - state.position.y;
    const dz = target.z + 0.5 - state.position.z;
    const horiz = Math.hypot(dx, dz);

    const yaw = (-Math.atan2(dx, dz) * 180) / Math.PI;
    const pitch = Math.max(-90, Math.min(90, (-Math.atan2(dy, horiz) * 180) / Math.PI));

    return { yaw, pitch };
  }

  private buildBreakTransaction(
    state: PlayerState,
    target: FoundBlock,
    face: number = 1
  ): Record<string, unknown> {
    return {
      legacy: { legacy_request_id: 0 },
      actions: [],
      data: {
        action_type: 'break_block',
        trigger_type: 'player_input',
        block_position: { x: target.x, y: target.y, z: target.z },
        face,
        hotbar_slot: state.selectedSlot,
        hand: 'main_hand',
        held_item: state.heldItem ?? { network_id: 0 },
        player_pos: {
          x: state.position.x,
          y: state.position.y,
          z: state.position.z
        },
        click_pos: { x: 0.5, y: 0.25, z: 0.5 },
        block_runtime_id: target.runtimeId,
        client_prediction: 'success',
        client_cooldown_state: 'off'
      }
    };
  }
}
