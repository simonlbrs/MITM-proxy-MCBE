import minecraftData from 'minecraft-data';
import { Vec3 } from 'vec3';
import { foldVarInt64 } from '../utils/varInt64.js';

/**
 * Action sur un bloc injectable dans un paquet `player_auth_input`.
 */
export interface BlockActionEntry {
  action: string;
  position: { x: number; y: number; z: number };
  face: number;
}

/**
 * Surcharges d'entrées préparées par les modules actifs pour le tick autonome courant.
 */
export interface PendingInputFrame {
  moveVector: { x: number; z: number };
  inputFlags: Set<string>;
  blockActions: BlockActionEntry[];
  transaction?: Record<string, unknown>;
  itemStackRequest?: Record<string, unknown>;
}

/**
 * Convertit de manière sûre une valeur numérique ou BigInt issue d'un paquet Protodef en `bigint`.
 */
export function toBigIntSafe(value: unknown, fallback = 0n): bigint {
  if (typeof value === 'bigint') return value;
  if (typeof value === 'number' && Number.isFinite(value)) return BigInt(Math.trunc(value));
  if (typeof value === 'string' && value.trim() !== '') {
    try {
      return BigInt(value);
    } catch {
      return fallback;
    }
  }
  return fallback;
}

/**
 * Maintient l'état synchronisé en temps réel du joueur local entre le client et le serveur Bedrock.
 */
export class PlayerState {
  public runtimeEntityId: bigint = 0n;
  public uniqueEntityId: bigint = 0n;

  public position: Vec3 = new Vec3(0, 0, 0);
  public delta: Vec3 = new Vec3(0, 0, 0);
  public pitch: number = 0;
  public yaw: number = 0;
  public headYaw: number = 0;
  public onGround: boolean = true;

  public currentTick: bigint = 0n;
  public selectedSlot: number = 0;
  public heldItem: Record<string, unknown> = { network_id: 0 };
  public windowId: string | number = 'inventory';

  /** Registre `network_id -> nom d'item` envoyé par le serveur via `item_registry` (inclut les items moddés). */
  public readonly itemRegistry: Map<number, string> = new Map();

  /** Contenu des slots d'inventaire du joueur (`0..35`), synchronisé via `inventory_content` et `inventory_slot`. */
  public readonly inventorySlots: Map<number, Record<string, unknown>> = new Map();

  /** Timestamp (ms) du dernier `player_auth_input` légitime reçu du client local. */
  public lastClientInputTime: number = 0;

  /** Indique si `start_game` a été reçu et que la session de jeu est prête. */
  public isInitialized: boolean = false;

  /** Métadonnées de mode d'entrée conservées depuis le client réel pour le mode autonome. */
  public inputMode: string = 'mouse';
  public playMode: string = 'normal';
  public interactionModel: string = 'crosshair';
  public protocolVersion: string = '1.26.70';
  public usesArrayInputData: boolean = true;
  public commandRequestVersionIsString: boolean = true;

  private pendingFrame: PendingInputFrame = this.createEmptyFrame();
  /** Le serveur a téléporté le joueur : à confirmer dans le prochain `player_auth_input`, comme le vrai client. */
  private teleportToConfirm: boolean = false;

  /**
   * Réinitialise l'état lors d'une nouvelle connexion ou déconnexion.
   */
  public reset(): void {
    this.runtimeEntityId = 0n;
    this.uniqueEntityId = 0n;
    this.position.set(0, 0, 0);
    this.delta.set(0, 0, 0);
    this.pitch = 0;
    this.yaw = 0;
    this.headYaw = 0;
    this.onGround = true;
    this.currentTick = 0n;
    this.selectedSlot = 0;
    this.heldItem = { network_id: 0 };
    this.windowId = 'inventory';
    this.itemRegistry.clear();
    this.inventorySlots.clear();
    this.lastClientInputTime = 0;
    this.isInitialized = false;
    this.teleportToConfirm = false;
    this.pendingFrame = this.createEmptyFrame();
  }

  /**
   * Inspecte le schéma `minecraft-data` de la version active afin d'adapter dynamiquement
   * la structure des paquets synthétiques (`player_auth_input`, `command_request`).
   */
  public configureForVersion(version: string): void {
    this.protocolVersion = version;
    try {
      const data = minecraftData(`bedrock_${version}`) as {
        protocol?: { types?: Record<string, unknown> };
      } | null;
      const types = data?.protocol?.types;
      if (!types) return;

      const pai = types.packet_player_auth_input as [string, Array<{ name: string; type: unknown }>] | undefined;
      const inputDataField = pai?.[1]?.find((f) => f.name === 'input_data');
      if (inputDataField) {
        this.usesArrayInputData = Array.isArray(inputDataField.type) && inputDataField.type[0] === 'array';
      }

      const cmdReq = types.packet_command_request as [string, Array<{ name: string; type: unknown }>] | undefined;
      const versionField = cmdReq?.[1]?.find((f) => f.name === 'version');
      if (versionField) {
        this.commandRequestVersionIsString = versionField.type === 'string';
      }
    } catch {
      // Conserve les valeurs par défaut modernes si la version exacte n'est pas indexée dans minecraft-data
    }
  }

  /**
   * Met à jour l'état du joueur à partir des paquets `clientbound` (Serveur -> Client).
   */
  public onClientbound(name: string, params: Record<string, any>): void {
    switch (name) {
      case 'start_game': {
        this.runtimeEntityId = toBigIntSafe(params.runtime_entity_id, this.runtimeEntityId);
        this.uniqueEntityId = toBigIntSafe(params.entity_id, this.uniqueEntityId);

        if (params.player_position) {
          this.position.set(
            Number(params.player_position.x ?? 0),
            Number(params.player_position.y ?? 0),
            Number(params.player_position.z ?? 0)
          );
        }

        // En Bedrock Protodef, `vec2f` possède les composantes `{ x, z }`
        if (params.rotation) {
          this.pitch = Number(params.rotation.x ?? 0);
          this.yaw = Number(params.rotation.z ?? params.rotation.y ?? 0);
          this.headYaw = this.yaw;
        }

        this.currentTick = toBigIntSafe(params.current_tick, 0n);
        this.lastClientInputTime = Date.now();
        this.isInitialized = true;
        break;
      }

      case 'move_player': {
        if (this.isInitialized && this.isOwnMovePlayer(params)) {
          if (params.position) {
            this.position.set(
              Number(params.position.x ?? this.position.x),
              Number(params.position.y ?? this.position.y),
              Number(params.position.z ?? this.position.z)
            );
          }
          if (params.pitch !== undefined) this.pitch = Number(params.pitch);
          if (params.yaw !== undefined) this.yaw = Number(params.yaw);
          if (params.head_yaw !== undefined) this.headYaw = Number(params.head_yaw);
          if (typeof params.on_ground === 'boolean') this.onGround = params.on_ground;
          if (params.mode === 'teleport') this.confirmTeleport();
        }
        break;
      }

      case 'correct_player_move_prediction': {
        if (params.position) {
          this.position.set(
            Number(params.position.x ?? this.position.x),
            Number(params.position.y ?? this.position.y),
            Number(params.position.z ?? this.position.z)
          );
        }
        if (params.delta) {
          this.delta.set(
            Number(params.delta.x ?? 0),
            Number(params.delta.y ?? 0),
            Number(params.delta.z ?? 0)
          );
        }
        if (typeof params.on_ground === 'boolean') this.onGround = params.on_ground;
        break;
      }

      case 'item_registry': {
        if (Array.isArray(params.itemstates)) {
          for (const entry of params.itemstates) {
            if (entry && typeof entry.runtime_id === 'number' && typeof entry.name === 'string') {
              this.itemRegistry.set(entry.runtime_id, entry.name);
            }
          }
        }
        break;
      }

      case 'inventory_content': {
        if ((params.window_id === 'inventory' || params.window_id === 0) && Array.isArray(params.input)) {
          for (let i = 0; i < params.input.length; i++) {
            const item = params.input[i];
            if (item && typeof item === 'object') {
              this.inventorySlots.set(i, { ...item });
            }
          }
          const current = this.inventorySlots.get(this.selectedSlot);
          if (current) {
            this.heldItem = { ...current };
          }
        }
        break;
      }

      case 'inventory_slot': {
        if ((params.window_id === 'inventory' || params.window_id === 0) && params.item && typeof params.item === 'object') {
          const slot = Number(params.slot ?? -1);
          if (slot >= 0) {
            this.inventorySlots.set(slot, { ...params.item });
            if (slot === this.selectedSlot) {
              this.heldItem = { ...params.item };
            }
          }
        }
        break;
      }

      case 'mob_equipment': {
        const targetId = toBigIntSafe(params.runtime_entity_id, -1n);
        if (this.isInitialized && targetId === this.runtimeEntityId) {
          this.selectedSlot = Number(params.selected_slot ?? params.slot ?? this.selectedSlot);
          if (params.item && typeof params.item === 'object') {
            this.heldItem = { ...params.item };
            this.inventorySlots.set(this.selectedSlot, { ...params.item });
          }
          if (params.window_id !== undefined) {
            this.windowId = params.window_id;
          }
        }
        break;
      }
    }
  }

  /**
   * Ce `move_player` concerne-t-il le joueur ? Le protocole y décrit `runtime_id` sur 32 bits, alors que
   * certains serveurs utilisent des identifiants de 64 bits : la valeur lue est alors déformée.
   */
  public isOwnMovePlayer(params: Record<string, any>): boolean {
    return Number(params.runtime_id) === foldVarInt64(this.runtimeEntityId);
  }

  /** Le joueur vient d'être téléporté à `position` : le prochain paquet autonome le confirmera au serveur. */
  public confirmTeleport(position: { x: number; y: number; z: number } = this.position): void {
    this.position.set(position.x, position.y, position.z);
    this.delta.set(0, 0, 0);
    this.teleportToConfirm = true;
  }

  /**
   * Met à jour l'état du joueur à partir des paquets `serverbound` (Client -> Serveur) non annulés.
   */
  public onServerbound(name: string, params: Record<string, any>): void {
    switch (name) {
      case 'player_auth_input': {
        this.lastClientInputTime = Date.now();
        this.teleportToConfirm = false;

        if (params.position) {
          this.position.set(
            Number(params.position.x ?? this.position.x),
            Number(params.position.y ?? this.position.y),
            Number(params.position.z ?? this.position.z)
          );
        }
        if (params.delta) {
          this.delta.set(
            Number(params.delta.x ?? 0),
            Number(params.delta.y ?? 0),
            Number(params.delta.z ?? 0)
          );
        }

        if (params.pitch !== undefined) this.pitch = Number(params.pitch);
        if (params.yaw !== undefined) this.yaw = Number(params.yaw);
        if (params.head_yaw !== undefined) this.headYaw = Number(params.head_yaw);
        if (params.tick !== undefined) this.currentTick = toBigIntSafe(params.tick, this.currentTick);

        if (params.input_mode) this.inputMode = String(params.input_mode);
        if (params.play_mode) this.playMode = String(params.play_mode);
        if (params.interaction_model) this.interactionModel = String(params.interaction_model);
        if (params.input_data !== undefined) {
          this.usesArrayInputData = Array.isArray(params.input_data);
          // Le client signale `vertical_collision` sur chaque tick où il touche le sol
          this.onGround = this.usesArrayInputData
            ? params.input_data.includes('vertical_collision')
            : Boolean(params.input_data?.vertical_collision);
        }
        break;
      }

      // Le client y indique son propre identifiant, qui peut différer de celui de `start_game` après un changement de serveur
      case 'set_local_player_as_initialized':
      case 'animate': {
        this.runtimeEntityId = toBigIntSafe(params.runtime_entity_id, this.runtimeEntityId);
        break;
      }

      case 'mob_equipment': {
        this.selectedSlot = Number(params.selected_slot ?? params.slot ?? this.selectedSlot);
        if (params.item && typeof params.item === 'object') {
          this.heldItem = { ...params.item };
          this.inventorySlots.set(this.selectedSlot, { ...params.item });
        } else {
          const cached = this.inventorySlots.get(this.selectedSlot);
          if (cached) this.heldItem = { ...cached };
        }
        if (params.window_id !== undefined) {
          this.windowId = params.window_id;
        }
        break;
      }
    }
  }

  /**
   * Résout le nom d'un item (`minecraft:...` ou item moddé du serveur) depuis son `network_id`.
   */
  public getItemName(networkId: number): string {
    if (networkId === 0) return 'minecraft:air (Main vide)';
    return this.itemRegistry.get(networkId) ?? `unknown_item (id=${networkId})`;
  }

  /**
   * Retourne l'objet actuellement tenu en main (en priorisant le slot synchronisé de l'inventaire).
   */
  public getCurrentHeldItem(): Record<string, unknown> {
    return this.inventorySlots.get(this.selectedSlot) ?? this.heldItem;
  }

  // --- API d'injection d'actions pour les modules en mode autonome ---

  /**
   * Oriente le regard du joueur (utilisé dès le prochain paquet `player_auth_input` autonome).
   */
  public setRotation(yaw: number, pitch: number, headYaw: number = yaw): void {
    this.yaw = yaw;
    this.pitch = Math.max(-90, Math.min(90, pitch));
    this.headYaw = headYaw;
  }

  /**
   * Définit le vecteur de déplacement (`strafe` sur X, `forward` sur Z) pour le tick autonome courant.
   */
  public setMoveVector(strafe: number, forward: number): void {
    this.pendingFrame.moveVector = {
      x: Math.max(-1, Math.min(1, strafe)),
      z: Math.max(-1, Math.min(1, forward))
    };
  }

  /**
   * Active un flag d'entrée (ex: `'jumping'`, `'sneaking'`, `'missed_swing'`, `'block_action'`) sur le tick courant.
   */
  public addInputFlag(flag: string): void {
    this.pendingFrame.inputFlags.add(flag);
  }

  /**
   * Ajoute une action sur un bloc pour le tick autonome courant.
   */
  public queueBlockAction(action: BlockActionEntry): void {
    this.pendingFrame.blockActions.push(action);
    this.pendingFrame.inputFlags.add('block_action');
  }

  /**
   * Définit une `transaction` (ex: `break_block` dans `TransactionUseItem`) pour le tick autonome courant.
   */
  public setPendingTransaction(transaction: Record<string, unknown>): void {
    this.pendingFrame.transaction = transaction;
    this.pendingFrame.inputFlags.add('item_interact');
  }

  /** Indique si un module agit déjà sur un bloc pendant le tick autonome courant. */
  public hasPendingBlockAction(): boolean {
    return this.pendingFrame.transaction !== undefined || this.pendingFrame.blockActions.length > 0;
  }

  /**
   * Consomme les surcharges d'entrées accumulées pendant le tick courant et construit
   * les paramètres complets d'un paquet `player_auth_input` valide.
   */
  public buildAutonomousAuthInputPacket(): Record<string, unknown> {
    const frame = this.pendingFrame;
    this.pendingFrame = this.createEmptyFrame();

    // Indicateurs présents dans tous les paquets d'un vrai client
    frame.inputFlags.add('block_breaking_delay_enabled');
    if (this.onGround) frame.inputFlags.add('vertical_collision');
    if (this.teleportToConfirm) frame.inputFlags.add('handled_teleport');
    this.teleportToConfirm = false;

    const yawRad = (this.yaw * Math.PI) / 180;
    const pitchRad = (this.pitch * Math.PI) / 180;
    const cosPitch = Math.cos(pitchRad);

    const cameraOrientation = {
      x: -Math.sin(yawRad) * cosPitch,
      y: -Math.sin(pitchRad),
      z: Math.cos(yawRad) * cosPitch
    };

    let inputData: unknown;
    if (this.usesArrayInputData) {
      inputData = Array.from(frame.inputFlags);
    } else {
      const flagsObj: Record<string, boolean> = {};
      for (const flag of frame.inputFlags) {
        flagsObj[flag] = true;
      }
      inputData = flagsObj;
    }

    const packet: Record<string, unknown> = {
      pitch: this.pitch,
      yaw: this.yaw,
      position: {
        x: this.position.x,
        y: this.position.y,
        z: this.position.z
      },
      move_vector: {
        x: frame.moveVector.x,
        z: frame.moveVector.z
      },
      head_yaw: this.headYaw,
      input_data: inputData,
      input_mode: this.inputMode,
      play_mode: this.playMode,
      interaction_model: this.interactionModel,
      interact_rotation: {
        x: this.pitch,
        z: this.headYaw
      },
      tick: this.currentTick,
      delta: {
        x: this.delta.x,
        y: this.delta.y,
        z: this.delta.z
      },
      transaction: frame.transaction,
      item_stack_request: frame.itemStackRequest,
      block_action: frame.blockActions.length > 0 ? frame.blockActions : undefined,
      analogue_move_vector: {
        x: frame.moveVector.x,
        z: frame.moveVector.z
      },
      camera_orientation: cameraOrientation,
      raw_move_vector: {
        x: frame.moveVector.x,
        z: frame.moveVector.z
      }
    };

    return packet;
  }

  private createEmptyFrame(): PendingInputFrame {
    return {
      moveVector: { x: 0, z: 0 },
      inputFlags: new Set<string>(),
      blockActions: []
    };
  }
}
