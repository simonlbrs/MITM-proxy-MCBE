import type { DeserializedPacket } from '../../core/MitmServer.js';
import type { PlayerState } from '../../state/PlayerState.js';
import { LiveConsoleWindow } from '../../utils/ConsoleWindow.js';
import { BotModule } from '../BotModule.js';

interface LastInteractedBlock {
  x: number;
  y: number;
  z: number;
  runtimeId: number;
  action: string;
  time: string;
}

/**
 * Ouvre une fenêtre CMD dédiée affichant en temps réel le bloc visé par le curseur,
 * les blocs aux pieds/sous les pieds, ainsi que le dernier bloc cliqué ou cassé
 * (très utile pour relever les `block_runtime_id` exacts sur un serveur moddé).
 */
export class LookBlockModule extends BotModule {
  private readonly win = new LiveConsoleWindow(
    'Bedrock MITM - Bloc vise (lookblock)',
    'lookblock.txt'
  );
  private tickCounter: number = 0;
  private lastInteracted: LastInteractedBlock | null = null;

  constructor() {
    super(
      'lookblock',
      'Ouvre un CMD affichant en temps réel le bloc visé par votre curseur et son block_runtime_id.'
    );
  }

  public override onEnable(): void {
    this.tickCounter = 0;
    this.win.open(this.renderScreen(this.state));
    this.sendLocalMessage('§aFenêtre CMD d’inspection de bloc ouverte (§flookblock§a).');
  }

  public override onDisable(): void {
    this.win.markStopped('=== Module lookblock désactivé ===\nVous pouvez fermer cette fenêtre.');
    this.sendLocalMessage('§cModule lookblock arrêté.');
  }

  public override onTick(_tick: bigint, state: PlayerState): void {
    this.tickCounter += 1;
    // Rafraîchit toutes les 2 ticks (10 fois/seconde)
    if (this.tickCounter % 2 !== 0) return;
    this.win.write(this.renderScreen(state));
  }

  public override onServerbound(
    name: string,
    params: Record<string, any>,
    _des: DeserializedPacket
  ): void {
    // 1. Cas `player_auth_input` avec `transaction` (`break_block` / `click_block`)
    if (name === 'player_auth_input' && params.transaction?.data?.block_position) {
      const tx = params.transaction.data;
      const bx = Math.floor(Number(tx.block_position.x));
      const by = Math.floor(Number(tx.block_position.y));
      const bz = Math.floor(Number(tx.block_position.z));
      const runtimeId =
        Number(tx.block_runtime_id ?? 0) ||
        this.mitm.world.getBlockRuntimeId(bx, by, bz) ||
        0;
      this.recordInteraction(bx, by, bz, runtimeId, String(tx.action_type ?? 'interact'));
      return;
    }

    // 2. Cas `player_auth_input` avec `block_action` (`start_break`, `crack_break`, `predict_break`, `stop_break`)
    if (name === 'player_auth_input' && Array.isArray(params.block_action) && params.block_action.length > 0) {
      const act = params.block_action[0];
      if (act?.position) {
        const bx = Math.floor(Number(act.position.x));
        const by = Math.floor(Number(act.position.y));
        const bz = Math.floor(Number(act.position.z));
        const runtimeId = this.mitm.world.getBlockRuntimeId(bx, by, bz) ?? 0;
        this.recordInteraction(bx, by, bz, runtimeId, String(act.action ?? 'block_action'));
      }
      return;
    }

    // 3. Cas `inventory_transaction` (`item_use` sur un bloc)
    if (name === 'inventory_transaction' && params.transaction?.transaction_data?.block_position) {
      const td = params.transaction.transaction_data;
      const bx = Math.floor(Number(td.block_position.x));
      const by = Math.floor(Number(td.block_position.y));
      const bz = Math.floor(Number(td.block_position.z));
      const runtimeId =
        Number(td.block_runtime_id ?? 0) ||
        this.mitm.world.getBlockRuntimeId(bx, by, bz) ||
        0;
      this.recordInteraction(bx, by, bz, runtimeId, String(td.action_type ?? 'inventory_tx'));
    }
  }

  private recordInteraction(
    x: number,
    y: number,
    z: number,
    runtimeId: number,
    action: string
  ): void {
    this.lastInteracted = {
      x,
      y,
      z,
      runtimeId,
      action,
      time: new Date().toISOString().slice(11, 19)
    };
    this.win.write(this.renderScreen(this.state));
  }

  private renderScreen(state: PlayerState): string {
    const world = this.mitm.world;
    const pos = state.position;
    const hit = world.raycastBlock(pos, state.yaw, state.pitch, 6.0);

    const feetX = Math.floor(pos.x);
    const feetY = Math.floor(pos.y - 1.62);
    const feetZ = Math.floor(pos.z);

    const atFeetId = world.getBlockRuntimeId(feetX, feetY, feetZ);
    const belowFeetId = world.getBlockRuntimeId(feetX, feetY - 1, feetZ);

    const lines: string[] = [
      '============================================================',
      '        BEDROCK MITM - INSPECTEUR DE BLOC (CURSEUR)',
      '============================================================',
      ` Position yeux : X=${pos.x.toFixed(2)}  Y=${pos.y.toFixed(2)}  Z=${pos.z.toFixed(2)}`,
      ` Regard        : Yaw=${state.yaw.toFixed(1)}°  Pitch=${state.pitch.toFixed(1)}°`,
      ` Cache monde   : ${world.getSubChunkCount()} subchunk(s) | IDs hashés: ${
        world.isBlockNetworkIdsHashed() ? 'OUI' : 'NON'
      }`,
      '------------------------------------------------------------',
      ' [BLOC VISÉ PAR LE CURSEUR (portée 6.0 blocs)]'
    ];

    if (hit) {
      lines.push(`   Coordonnées      : X=${hit.x}  Y=${hit.y}  Z=${hit.z}`);
      lines.push(`   Distance         : ${hit.distance.toFixed(2)} blocs`);
      lines.push(`   block_runtime_id : ${hit.runtimeId}`);
      lines.push(`   Nom (vanilla)    : ${hit.name}`);
    } else {
      lines.push('   Aucun bloc détecté sous le curseur (air ou chunk non chargé).');
    }

    lines.push('------------------------------------------------------------');
    lines.push(' [BLOCS AUTOUR DE VOS PIEDS]');
    lines.push(
      `   Aux pieds (${feetX}, ${feetY}, ${feetZ})      : ${
        atFeetId !== undefined ? `id=${atFeetId} (${world.getBlockLabel(atFeetId)})` : 'non chargé'
      }`
    );
    lines.push(
      `   Sous pieds (${feetX}, ${feetY - 1}, ${feetZ}) : ${
        belowFeetId !== undefined
          ? `id=${belowFeetId} (${world.getBlockLabel(belowFeetId)})`
          : 'non chargé'
      }`
    );

    lines.push('------------------------------------------------------------');
    lines.push(' [DERNIER BLOC CLIQUÉ / CASSÉ (client -> serveur)]');
    if (this.lastInteracted) {
      const li = this.lastInteracted;
      lines.push(`   Heure            : ${li.time} (${li.action})`);
      lines.push(`   Coordonnées      : X=${li.x}  Y=${li.y}  Z=${li.z}`);
      lines.push(`   block_runtime_id : ${li.runtimeId}`);
      lines.push(`   Nom (vanilla)    : ${world.getBlockLabel(li.runtimeId)}`);
    } else {
      lines.push('   Cliquez ou cassez un bloc en jeu pour afficher son ID exact.');
    }
    lines.push('============================================================');

    return lines.join('\n');
  }
}
