import { randomUUID } from 'node:crypto';
import { CommandManager } from '../commands/CommandManager.js';
import type { DeserializedPacket, MitmServer } from '../core/MitmServer.js';
import type { PlayerState } from '../state/PlayerState.js';

/**
 * Classe abstraite de base pour tous les modules d'automatisation exécutés sur le serveur local.
 * Fonctionne de manière transparente que le client Minecraft soit au premier plan ou en Alt-Tab.
 */
export abstract class BotModule {
  public readonly name: string;
  public readonly description: string;

  protected mitm!: MitmServer;
  private enabled: boolean = false;

  constructor(name: string, description: string) {
    this.name = name;
    this.description = description;
  }

  /**
   * Injecte le contexte du `MitmServer` lors de l'enregistrement dans `ModuleManager`.
   */
  public bindMitm(mitm: MitmServer): void {
    this.mitm = mitm;
  }

  public isEnabled(): boolean {
    return this.enabled;
  }

  /** @internal Piloté par `ModuleManager` */
  public _setEnabled(state: boolean): void {
    this.enabled = state;
  }

  /** Accès direct à l'état synchronisé du joueur. */
  protected get state(): PlayerState {
    return this.mitm.state;
  }

  // --- Hooks du cycle de vie à surcharger dans les sous-classes ---

  /** Appelé à l'activation du module. */
  public onEnable(): void {}

  /** Appelé à la désactivation du module ou à la déconnexion du joueur. */
  public onDisable(): void {}

  /** Appelé à chaque tick de la boucle 20 TPS (toutes les 50 ms). */
  public onTick(tick: bigint, state: PlayerState): void {}

  /** Appelé à chaque paquet reçu du serveur distant vers le client (`Serveur -> Client`). */
  public onClientbound(
    name: string,
    params: Record<string, any>,
    des: DeserializedPacket
  ): void {}

  /** Appelé à chaque paquet envoyé par le client local vers le serveur (`Client -> Serveur`). */
  public onServerbound(
    name: string,
    params: Record<string, any>,
    des: DeserializedPacket
  ): void {}

  // --- Méthodes utilitaires d'interaction serveur / client ---

  /**
   * Envoie un message de chat public au serveur distant sans ouvrir l'interface du client.
   */
  protected sendChat(message: string): void {
    const player = this.mitm?.getActivePlayer();
    if (!player?.upstream) return;

    player.upstream.queue('text', {
      type: 'chat',
      needs_translation: false,
      category: 'authored',
      source_name: player.profile?.name ?? '',
      message,
      xuid: player.profile?.xuid ?? '',
      platform_chat_id: '',
      has_filtered_message: false
    });
  }

  /**
   * Exécute une commande slash (ex: `/spawn` ou `say hello`) directement auprès du serveur distant.
   */
  protected sendCommand(command: string): void {
    const player = this.mitm?.getActivePlayer();
    if (!player?.upstream) return;

    const normalized = command.startsWith('/') ? command : `/${command}`;
    const versionValue = this.state.commandRequestVersionIsString ? 'latest' : 38;

    player.upstream.queue('command_request', {
      command: normalized,
      origin: {
        type: 'player',
        uuid: player.profile?.uuid ?? '00000000-0000-0000-0000-000000000000',
        request_id: randomUUID(),
        player_entity_id: this.state.uniqueEntityId
      },
      internal: false,
      version: versionValue
    });
  }

  /**
   * Change le slot actif de la hotbar (0 à 8) côté serveur et met à jour `PlayerState`.
   */
  protected selectSlot(slot: number): void {
    if (slot < 0 || slot > 8) return;
    const player = this.mitm?.getActivePlayer();
    if (!player?.upstream || !this.state.isInitialized) return;

    this.state.selectedSlot = slot;
    player.upstream.queue('mob_equipment', {
      runtime_entity_id: this.state.runtimeEntityId,
      item: { network_id: 0 },
      slot,
      selected_slot: slot,
      window_id: 'inventory'
    });
  }

  /**
   * Affiche une notification privée uniquement dans le chat local du joueur.
   */
  protected sendLocalMessage(message: string): void {
    const player = this.mitm?.getActivePlayer();
    if (!player) return;

    CommandManager.sendLocalMessage(
      player,
      `§8[§e${this.name}§8] §7${message}`
    );
  }
}
