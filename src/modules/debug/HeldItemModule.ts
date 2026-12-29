import type { DeserializedPacket } from '../../core/MitmServer.js';
import type { PlayerState } from '../../state/PlayerState.js';
import { LiveConsoleWindow } from '../../utils/ConsoleWindow.js';
import { BotModule } from '../BotModule.js';

/**
 * Ouvre une fenêtre CMD dédiée affichant en temps réel l'objet tenu dans la main du joueur :
 * nom résolu depuis `item_registry` (y compris les items moddés du serveur), `network_id`,
 * quantité, metadata, `stack_id`, `block_runtime_id` et données NBT (`extra`).
 */
export class HeldItemModule extends BotModule {
  private readonly win = new LiveConsoleWindow(
    'Bedrock MITM - Objet en main (helditem)',
    'helditem.txt'
  );
  private tickCounter: number = 0;

  constructor() {
    super(
      'helditem',
      'Ouvre un CMD affichant en temps réel l’objet tenu en main (ID, nom moddé, quantité, NBT).'
    );
  }

  public override onEnable(): void {
    this.tickCounter = 0;
    this.win.open(this.renderScreen(this.state));
    this.sendLocalMessage('§aFenêtre CMD d’inspection d’objet en main ouverte (§fhelditem§a).');
  }

  public override onDisable(): void {
    this.win.markStopped('=== Module helditem désactivé ===\nVous pouvez fermer cette fenêtre.');
    this.sendLocalMessage('§cModule helditem arrêté.');
  }

  public override onTick(_tick: bigint, state: PlayerState): void {
    this.tickCounter += 1;
    // Rafraîchit toutes les 4 ticks (5 fois/seconde)
    if (this.tickCounter % 4 !== 0) return;
    this.win.write(this.renderScreen(state));
  }

  public override onClientbound(
    name: string,
    _params: Record<string, any>,
    _des: DeserializedPacket
  ): void {
    if (
      name === 'mob_equipment' ||
      name === 'inventory_slot' ||
      name === 'inventory_content' ||
      name === 'item_registry'
    ) {
      this.win.write(this.renderScreen(this.state));
    }
  }

  public override onServerbound(
    name: string,
    _params: Record<string, any>,
    _des: DeserializedPacket
  ): void {
    if (name === 'mob_equipment') {
      this.win.write(this.renderScreen(this.state));
    }
  }

  private renderScreen(state: PlayerState): string {
    const item = state.getCurrentHeldItem() as Record<string, any>;
    const networkId = Number(item?.network_id ?? 0);
    const itemName = state.getItemName(networkId);
    const count = Number(item?.count ?? 0);
    const metadata = Number(item?.metadata ?? 0);
    const stackId = item?.has_stack_id ? item?.stack_id : 'aucun';
    const blockRuntimeId = item?.block_runtime_id ?? 0;

    const lines: string[] = [
      '============================================================',
      '        BEDROCK MITM - INSPECTEUR D’OBJET EN MAIN',
      '============================================================',
      ` Slot Hotbar actif : ${state.selectedSlot + 1} / 9 (index ${state.selectedSlot})`,
      ` Registre serveur  : ${state.itemRegistry.size} item(s) connus via item_registry`,
      '------------------------------------------------------------',
      ` Nom               : ${itemName}`,
      ` network_id        : ${networkId}`,
      ` Quantité (count)  : ${networkId === 0 ? 0 : count}`,
      ` Metadata / Damage : ${metadata}`,
      ` Stack ID          : ${String(stackId)}`,
      ` block_runtime_id  : ${String(blockRuntimeId)}`,
      '------------------------------------------------------------',
      ' [DONNÉES EXTRA / NBT]'
    ];

    if (networkId === 0) {
      lines.push('   (Main vide)');
    } else if (item?.extra) {
      lines.push(this.formatJson(item.extra));
    } else {
      lines.push('   (Aucune donnée NBT / extra)');
    }

    lines.push('============================================================');
    return lines.join('\n');
  }

  private formatJson(obj: unknown): string {
    try {
      const json = JSON.stringify(
        obj,
        (_key, value: unknown) => {
          if (typeof value === 'bigint') return `${value.toString()}n`;
          if (Buffer.isBuffer(value) || value instanceof Uint8Array) {
            return `<Buffer ${value.byteLength}B>`;
          }
          return value;
        },
        2
      );
      if (!json) return '   {}';
      // Limite raisonnable pour rester lisible dans la fenêtre CMD
      const truncated = json.length > 2000 ? `${json.slice(0, 2000)}\n... (tronqué)` : json;
      return truncated
        .split('\n')
        .map((l) => `   ${l}`)
        .join('\n');
    } catch {
      return '   [Données non sérialisables]';
    }
  }
}
