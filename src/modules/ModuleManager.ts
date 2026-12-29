import type { DeserializedPacket, MitmServer } from '../core/MitmServer.js';
import type { PlayerState } from '../state/PlayerState.js';
import type { BotModule } from './BotModule.js';

/**
 * Gère le registre des modules d'automatisation, leur cycle d'activation/désactivation
 * et la distribution sécurisée des événements de ticks et de paquets réseau.
 */
export class ModuleManager {
  private readonly mitm: MitmServer;
  private readonly modules: Map<string, BotModule> = new Map();

  constructor(mitm: MitmServer) {
    this.mitm = mitm;
  }

  /**
   * Enregistre un module dans le gestionnaire.
   */
  public register(module: BotModule): void {
    const key = module.name.toLowerCase();
    if (this.modules.has(key)) {
      throw new Error(`Un module nommé "${module.name}" est déjà enregistré.`);
    }
    module.bindMitm(this.mitm);
    this.modules.set(key, module);
  }

  public get(name: string): BotModule | undefined {
    return this.modules.get(name.toLowerCase());
  }

  public getAll(): BotModule[] {
    return Array.from(this.modules.values());
  }

  public getActive(): BotModule[] {
    return this.getAll().filter((mod) => mod.isEnabled());
  }

  /**
   * Active un module par son nom.
   */
  public enable(name: string): boolean {
    const mod = this.get(name);
    if (!mod) return false;
    if (mod.isEnabled()) return true;

    mod._setEnabled(true);
    try {
      mod.onEnable();
    } catch (err) {
      mod._setEnabled(false);
      console.error(`[ModuleManager] Erreur dans ${mod.name}.onEnable():`, err);
      return false;
    }
    return true;
  }

  /**
   * Désactive un module par son nom.
   */
  public disable(name: string): boolean {
    const mod = this.get(name);
    if (!mod) return false;
    if (!mod.isEnabled()) return true;

    mod._setEnabled(false);
    try {
      mod.onDisable();
    } catch (err) {
      console.error(`[ModuleManager] Erreur dans ${mod.name}.onDisable():`, err);
    }
    return true;
  }

  /**
   * Bascule l'état d'un module (`ON` <-> `OFF`).
   */
  public toggle(name: string): { found: boolean; enabled: boolean; module?: BotModule } {
    const mod = this.get(name);
    if (!mod) {
      return { found: false, enabled: false };
    }

    if (mod.isEnabled()) {
      this.disable(mod.name);
    } else {
      this.enable(mod.name);
    }

    return {
      found: true,
      enabled: mod.isEnabled(),
      module: mod
    };
  }

  /**
   * Désactive proprement tous les modules actifs (ex: lors de la déconnexion du client).
   */
  public disableAll(): void {
    for (const mod of this.modules.values()) {
      if (mod.isEnabled()) {
        this.disable(mod.name);
      }
    }
  }

  /**
   * Distribué à 20 TPS aux modules actifs.
   */
  public dispatchTick(tick: bigint, state: PlayerState): void {
    for (const mod of this.modules.values()) {
      if (!mod.isEnabled()) continue;
      try {
        mod.onTick(tick, state);
      } catch (err) {
        console.error(`[ModuleManager] Erreur dans ${mod.name}.onTick():`, err);
      }
    }
  }

  /**
   * Distribué sur chaque paquet `clientbound` (Serveur -> Client) aux modules actifs.
   */
  public dispatchClientbound(
    name: string,
    params: Record<string, any>,
    des: DeserializedPacket
  ): void {
    for (const mod of this.modules.values()) {
      if (!mod.isEnabled()) continue;
      try {
        mod.onClientbound(name, params, des);
      } catch (err) {
        console.error(`[ModuleManager] Erreur dans ${mod.name}.onClientbound(${name}):`, err);
      }
    }
  }

  /**
   * Distribué sur chaque paquet `serverbound` (Client -> Serveur) aux modules actifs.
   */
  public dispatchServerbound(
    name: string,
    params: Record<string, any>,
    des: DeserializedPacket
  ): void {
    for (const mod of this.modules.values()) {
      if (!mod.isEnabled()) continue;
      try {
        mod.onServerbound(name, params, des);
      } catch (err) {
        console.error(`[ModuleManager] Erreur dans ${mod.name}.onServerbound(${name}):`, err);
      }
    }
  }
}
