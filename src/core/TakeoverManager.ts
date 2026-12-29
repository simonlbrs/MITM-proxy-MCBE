import type { PlayerState } from '../state/PlayerState.js';
import { encodeVarInt64 } from '../utils/varInt64.js';
import type { DeserializedPacket, RelayPlayer } from './MitmServer.js';

export type ControlMode = 'CLIENT' | 'AUTONOMOUS_ALT_TAB' | 'AUTONOMOUS_FORCED';

/**
 * Gère la continuité réseau en arrière-plan (Alt-Tab) et le mode autonome forcé (`.afk`).
 *
 * - Détecte l'arrêt d'envoi de `player_auth_input` par le client (> 200 ms).
 * - Bloque les paquets `player_auth_input` sporadiques du client pendant le mode autonome.
 * - Génère et envoie au serveur des paquets `player_auth_input` à 20 TPS incluant les actions des modules.
 * - Resynchronise la position, la rotation et le slot actif du client dès son retour au premier plan.
 */
export class TakeoverManager {
  private readonly state: PlayerState;
  private readonly clientTimeoutMs: number;
  private readonly getPlayer: () => RelayPlayer | null;

  private forcedAutonomous: boolean = false;
  private autoTakeoverActive: boolean = false;

  /** Suivi de cadence pour distinguer un paquet sporadique en arrière-plan d'une vraie reprise à 20 TPS. */
  private lastRawClientInputAt: number = 0;
  private clientResumeStreak: number = 0;

  /** Le client doit d'abord rejoindre la position du serveur avant que ses déplacements soient relayés. */
  private clientSyncDeadline: number = 0;
  private static readonly CLIENT_SYNC_TIMEOUT_MS = 2000;
  private static readonly CLIENT_SYNC_DISTANCE = 1.5;

  private static readonly RESUME_MAX_INTERVAL_MS = 130;
  private static readonly RESUME_REQUIRED_STREAK = 3;

  constructor(
    state: PlayerState,
    getPlayer: () => RelayPlayer | null,
    clientTimeoutMs: number = 200
  ) {
    this.state = state;
    this.getPlayer = getPlayer;
    this.clientTimeoutMs = clientTimeoutMs;
  }

  /**
   * Indique si le serveur local pilote actuellement le joueur à la place du client local.
   */
  public get isAutonomous(): boolean {
    return this.forcedAutonomous || this.autoTakeoverActive;
  }

  public get isForced(): boolean {
    return this.forcedAutonomous;
  }

  public getMode(): ControlMode {
    if (this.forcedAutonomous) return 'AUTONOMOUS_FORCED';
    if (this.autoTakeoverActive) return 'AUTONOMOUS_ALT_TAB';
    return 'CLIENT';
  }

  /**
   * Réinitialise l'état du gestionnaire lors de la déconnexion du client local.
   */
  public reset(): void {
    this.forcedAutonomous = false;
    this.autoTakeoverActive = false;
    this.lastRawClientInputAt = 0;
    this.clientResumeStreak = 0;
    this.clientSyncDeadline = 0;
  }

  /**
   * Active ou désactive manuellement le mode autonome forcé (commande `.afk`).
   */
  public toggleForcedAutonomous(): boolean {
    this.setForcedAutonomous(!this.forcedAutonomous);
    return this.forcedAutonomous;
  }

  public setForcedAutonomous(forced: boolean): void {
    if (forced === this.forcedAutonomous) return;

    if (forced) {
      this.forcedAutonomous = true;
      this.clientResumeStreak = 0;
      console.log('[TakeoverManager] Mode autonome FORCÉ activé (.afk).');
    } else {
      this.forcedAutonomous = false;
      this.autoTakeoverActive = false;
      this.clientResumeStreak = 0;
      this.state.lastClientInputTime = Date.now();
      this.resyncLocalClient();
      console.log('[TakeoverManager] Mode autonome FORCÉ désactivé -> Contrôle rendu au client.');
    }
  }

  /**
   * Intercepte chaque paquet `player_auth_input` émis par le client local avant mise à jour d'état.
   */
  public handleClientAuthInput(des: DeserializedPacket): void {
    const now = Date.now();

    // 1. Mode autonome forcé (.afk) : on bloque inconditionnellement tous les inputs du client
    if (this.forcedAutonomous) {
      des.canceled = true;
      return;
    }

    // 2. Mode autonome automatique (Alt-Tab) : on filtre les paquets sporadiques
    //    et on attend une cadence régulière (20 TPS) avant de rendre la main au client.
    if (this.autoTakeoverActive) {
      des.canceled = true;

      const interval = now - this.lastRawClientInputAt;
      this.lastRawClientInputAt = now;

      if (interval > 0 && interval <= TakeoverManager.RESUME_MAX_INTERVAL_MS) {
        this.clientResumeStreak += 1;
      } else {
        this.clientResumeStreak = 1;
      }

      if (this.clientResumeStreak >= TakeoverManager.RESUME_REQUIRED_STREAK) {
        this.autoTakeoverActive = false;
        this.clientResumeStreak = 0;
        this.state.lastClientInputTime = now;
        this.resyncLocalClient();
        console.log('[TakeoverManager] Reprise du client détectée -> Fin du mode autonome et resynchronisation.');
      }
      return;
    }

    // 3. Client pas encore replacé : ses anciennes positions feraient croire à une téléportation
    if (now < this.clientSyncDeadline) {
      const { x, y, z } = des.data.params.position ?? this.state.position;
      const { position } = this.state;
      if (Math.hypot(x - position.x, y - position.y, z - position.z) > TakeoverManager.CLIENT_SYNC_DISTANCE) {
        des.canceled = true;
        this.state.lastClientInputTime = now;
        return;
      }
      this.clientSyncDeadline = 0;
    }

    // 4. Mode client normal : le paquet est transmis tel quel au serveur
    this.lastRawClientInputAt = now;
    this.clientResumeStreak = 0;
  }

  /**
   * Exécuté toutes les 50 ms par `TickLoop`.
   * Vérifie l'inactivité du client, exécute le tick des modules actifs et émet `player_auth_input` si autonome.
   */
  public processTick(onModuleTick: (tick: bigint, state: PlayerState) => void): void {
    const player = this.getPlayer();
    if (!player || !player.upstream || !this.state.isInitialized) {
      return;
    }

    const now = Date.now();

    // Détection automatique d'un Alt-Tab (absence d'input client depuis > clientTimeoutMs)
    if (
      !this.isAutonomous &&
      this.state.lastClientInputTime > 0 &&
      now - this.state.lastClientInputTime > this.clientTimeoutMs
    ) {
      this.autoTakeoverActive = true;
      this.clientResumeStreak = 0;
      console.log(
        `[TakeoverManager] Aucun input client depuis ${now - this.state.lastClientInputTime} ms (> ${this.clientTimeoutMs} ms) -> Activation du mode autonome.`
      );
    }

    if (this.isAutonomous) {
      // Incrémente le tick serveur de manière continue (+1n toutes les 50 ms)
      this.state.currentTick += 1n;

      // Permet aux modules actifs d'injecter leurs rotations, mouvements et interactions dans PlayerState
      onModuleTick(this.state.currentTick, this.state);

      // Construit et met en file d'attente le paquet player_auth_input vers le serveur distant
      const authInputPacket = this.state.buildAutonomousAuthInputPacket();
      player.upstream.queue('player_auth_input', authInputPacket);
    } else {
      // En mode client actif, on cadence quand même les modules passifs/utilitaires à 20 TPS
      onModuleTick(this.state.currentTick, this.state);
    }
  }

  /** Place le client local à la position connue du serveur, comme le ferait une téléportation. */
  public moveLocalClient(yaw: number, pitch: number): void {
    const { runtimeEntityId, position, onGround } = this.state;
    const player = this.getPlayer();
    if (!player) return;

    const params = {
      runtime_id: 0,
      position: { x: position.x, y: position.y, z: position.z },
      pitch,
      yaw,
      head_yaw: yaw,
      // Seul mode avec lequel les serveurs déplacent le joueur local
      mode: 'teleport',
      on_ground: onGround,
      ridden_runtime_id: 0,
      teleport: { cause: 'unknown', source_entity_type: 0 },
      tick: 0n
    };
    const packet = player.serializer.createPacketBuffer({ name: 'move_player', params });
    // La bibliothèque limite `runtime_id` à 32 bits, et le client ignorerait alors le paquet : l'identifiant
    // complet remplace ici le 0 écrit juste après l'en-tête (un octet chacun).
    player.sendBuffer(Buffer.concat([packet.subarray(0, 1), encodeVarInt64(runtimeEntityId), packet.subarray(2)]));
  }

  /**
   * Resynchronise immédiatement le client local avec la position, la rotation et le slot connus du serveur.
   */
  public resyncLocalClient(): void {
    const player = this.getPlayer();
    if (!player || !this.state.isInitialized) return;

    try {
      this.clientSyncDeadline = Date.now() + TakeoverManager.CLIENT_SYNC_TIMEOUT_MS;
      this.moveLocalClient(this.state.yaw, this.state.pitch);

      player.queue('mob_equipment', {
        runtime_entity_id: this.state.runtimeEntityId,
        item: this.state.heldItem ?? { network_id: 0 },
        slot: this.state.selectedSlot,
        selected_slot: this.state.selectedSlot,
        window_id: this.state.windowId ?? 'inventory'
      });
    } catch (err) {
      console.error('[TakeoverManager] Échec lors de la resynchronisation du client local:', err);
    }
  }
}
