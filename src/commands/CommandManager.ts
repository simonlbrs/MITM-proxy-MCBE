import type { DeserializedPacket, MitmServer, RelayPlayer } from '../core/MitmServer.js';

/**
 * Intercepte les messages chat envoyés par le client local commençant par le préfixe configuré (ex: `.`)
 * afin d'exécuter des commandes privées sans jamais les transmettre au serveur distant.
 */
export class CommandManager {
  private readonly mitm: MitmServer;
  private readonly prefix: string;

  constructor(mitm: MitmServer, prefix: string = '.') {
    this.mitm = mitm;
    this.prefix = prefix;
  }

  /**
   * Envoie un message visible uniquement dans le chat du client Minecraft local.
   */
  public static sendLocalMessage(player: RelayPlayer, text: string): void {
    player.queue('text', {
      type: 'raw',
      needs_translation: false,
      category: 'message_only',
      message: text,
      xuid: '',
      platform_chat_id: '',
      has_filtered_message: false
    });
  }

  /**
   * Méthode d'instance délégant à `CommandManager.sendLocalMessage`.
   */
  public sendLocalMessage(player: RelayPlayer, text: string): void {
    CommandManager.sendLocalMessage(player, text);
  }

  /**
   * Analyse un paquet `serverbound`. Si c'est une commande privée, annule le paquet (`des.canceled = true`),
   * exécute la commande et retourne `true`.
   */
  public handleServerbound(
    player: RelayPlayer,
    name: string,
    params: Record<string, any>,
    des: DeserializedPacket
  ): boolean {
    if (name !== 'text' || typeof params.message !== 'string') {
      return false;
    }

    const trimmed = params.message.trim();
    if (!trimmed.startsWith(this.prefix)) {
      return false;
    }

    // Bloque l'envoi au serveur distant
    des.canceled = true;

    const rawBody = trimmed.slice(this.prefix.length).trim();
    if (!rawBody) {
      this.reply(player, `§cCommande vide. Tapez §b${this.prefix}help §cpour la liste des commandes.`);
      return true;
    }

    const [cmdName = '', ...args] = rawBody.split(/\s+/);
    this.executeCommand(player, cmdName.toLowerCase(), args);
    return true;
  }

  private executeCommand(player: RelayPlayer, command: string, args: string[]): void {
    switch (command) {
      case 'help': {
        const p = this.prefix;
        this.reply(
          player,
          [
            '§b--- Commandes Bedrock MITM ---',
            `§e${p}help §7: Affiche cette aide`,
            `§e${p}status §7: Position, tick, mode (Client / Autonome) et modules actifs`,
            `§e${p}modules §7: Liste tous les modules enregistrés`,
            `§e${p}toggle <nom> §7: Active ou désactive un module`,
            `§e${p}afk §7: Force ou quitte le mode autonome en arrière-plan`,
            `§e${p}log <on|advanced|off> §7: Ouvre un CMD de logs (filtré ou complet)`,
            `§e${p}log filter <mot|clear> §7: Filtre les paquets par mot-clé (ex: item, form)`
          ].join('\n')
        );
        break;
      }

      case 'status': {
        const { state, takeover, modules, logger } = this.mitm;
        const pos = state.position;
        const modeLabels = {
          CLIENT: '§aClient (Direct)',
          AUTONOMOUS_ALT_TAB: '§6Autonome (Alt-Tab détecté)',
          AUTONOMOUS_FORCED: '§dAutonome (Forcé via .afk)'
        } as const;

        const activeNames = modules.getActive().map((m) => m.name);
        const activeText = activeNames.length > 0 ? `§a${activeNames.join(', ')}` : '§7Aucun';

        const logMode = logger.getMode();
        const logFilter = logger.getSubstringFilter();
        const logLabel =
          logMode === 'off'
            ? '§cOFF'
            : logMode === 'advanced'
              ? `§dAVANCÉ (CMD)${logFilter ? ` §8[filtre: ${logFilter}]` : ''}`
              : `§aSIMPLE (CMD)${logFilter ? ` §8[filtre: ${logFilter}]` : ''}`;

        this.reply(
          player,
          [
            '§b--- État de Bedrock MITM ---',
            `§7Mode       : ${modeLabels[takeover.getMode()]}`,
            `§7Position   : §fX=${pos.x.toFixed(2)} Y=${pos.y.toFixed(2)} Z=${pos.z.toFixed(2)}`,
            `§7Rotation   : §fYaw=${state.yaw.toFixed(1)}° Pitch=${state.pitch.toFixed(1)}°`,
            `§7Tick       : §f${state.currentTick.toString()} §8(Slot: ${state.selectedSlot + 1}/9)`,
            `§7Logger     : ${logLabel}`,
            `§7Modules ON : ${activeText}`
          ].join('\n')
        );
        break;
      }

      case 'modules': {
        const all = this.mitm.modules.getAll();
        if (all.length === 0) {
          this.reply(player, '§7Aucun module enregistré.');
          return;
        }

        const lines = ['§b--- Modules Disponibles ---'];
        for (const mod of all) {
          const badge = mod.isEnabled() ? '§a[ON]' : '§c[OFF]';
          lines.push(`${badge} §e${mod.name} §7- ${mod.description}`);
        }
        this.reply(player, lines.join('\n'));
        break;
      }

      case 'toggle': {
        const targetName = args[0];
        if (!targetName) {
          this.reply(player, `§cUsage : §e${this.prefix}toggle <nom>`);
          return;
        }

        const result = this.mitm.modules.toggle(targetName);
        if (!result.found || !result.module) {
          this.reply(
            player,
            `§cModule introuvable : "${targetName}". Tapez §e${this.prefix}modules §cpour la liste.`
          );
          return;
        }

        const stateLabel = result.enabled ? '§aactivé' : '§cdésactivé';
        this.reply(player, `§7Module §e${result.module.name} ${stateLabel}§7.`);
        break;
      }

      case 'afk': {
        const forced = this.mitm.takeover.toggleForcedAutonomous();
        if (forced) {
          this.reply(
            player,
            '§dMode autonome FORCÉ activé. §7Les inputs du client sont bloqués et le serveur local maintient la session à 20 TPS.'
          );
        } else {
          this.reply(
            player,
            '§aMode autonome FORCÉ désactivé. §7Client resynchronisé et contrôle rendu.'
          );
        }
        break;
      }

      case 'log': {
        const sub = args[0]?.toLowerCase();
        if (sub === 'on' || sub === 'simple') {
          this.mitm.logger.setMode('simple');
          this.reply(
            player,
            '§7Logger : §aSIMPLE §7(bruit filtré, ouvert dans une fenêtre CMD dédiée).'
          );
          return;
        }

        if (sub === 'advanced' || sub === 'avance' || sub === 'avancé' || sub === 'all' || sub === 'full') {
          this.mitm.logger.setMode('advanced');
          this.reply(
            player,
            '§7Logger : §dAVANCÉ §7(tous les paquets conservés, ouvert dans la fenêtre CMD dédiée).'
          );
          return;
        }

        if (sub === 'off') {
          this.mitm.logger.setMode('off');
          this.reply(player, '§7Logger de paquets : §cDÉSACTIVÉ§7.');
          return;
        }

        if (sub === 'filter' || sub === 'filtre') {
          const term = args[1];
          if (!term || term.toLowerCase() === 'clear' || term.toLowerCase() === 'off' || term.toLowerCase() === 'reset') {
            this.mitm.logger.setSubstringFilter(null);
            this.reply(player, '§7Filtre de paquets personnalisé §csupprimé§7.');
          } else {
            this.mitm.logger.setSubstringFilter(term);
            this.reply(player, `§7Filtre de paquets actif : §e*${term}*§7.`);
          }
          return;
        }

        this.reply(
          player,
          `§cUsage : §e${this.prefix}log <on|advanced|off> §7ou §e${this.prefix}log filter <mot|clear>`
        );
        break;
      }

      default: {
        this.reply(
          player,
          `§cCommande inconnue "${this.prefix}${command}". Tapez §e${this.prefix}help §cpour l'aide.`
        );
      }
    }
  }

  private reply(player: RelayPlayer, message: string): void {
    CommandManager.sendLocalMessage(player, `§8[§bMITM§8] §r${message}`);
  }
}
