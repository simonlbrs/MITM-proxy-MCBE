import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

export type PacketDirection = 'serverbound' | 'clientbound';
export type LogMode = 'off' | 'simple' | 'advanced';

/**
 * Paquets très fréquents / bruit ambiant ignorés par défaut en mode `simple`
 * afin de ne conserver que les paquets lisibles et utiles (chat, inventaire, formulaires, commandes, interactions).
 */
export const DEFAULT_SIMPLE_BLACKLIST: readonly string[] = [
  'level_chunk',
  'subchunk',
  'subchunk_request',
  'update_subchunk_blocks',
  'player_auth_input',
  'network_chunk_publisher_update',
  'move_entity',
  'move_entity_delta',
  'set_entity_motion',
  'set_entity_data',
  'set_entity_link',
  'move_player',
  'add_entity',
  'add_player',
  'remove_entity',
  'update_attributes',
  'set_time',
  'set_score',
  'set_display_objective',
  'animate',
  'entity_event',
  'level_event',
  'level_sound_event',
  'level_sound_event_v1',
  'level_sound_event_v2',
  'play_sound',
  'spawn_particle_effect',
  'network_stack_latency',
  'tick_sync',
  'player_list',
  'player_skin',
  'mob_effect',
  'mob_armor_equipment',
  'interact',
  'client_bound_debug_renderer',
  'sync_entity_property',
  'update_block'
];

/**
 * Logger de paquets réseau filtrable qui ouvre une fenêtre CMD dédiée sur Windows
 * afin de ne jamais surcharger la console principale du serveur local.
 *
 * - Mode `simple` (`.log on`) : masque le bruit réseau (chunks, entités, scoreboard, ticks, sons).
 * - Mode `advanced` (`.log advanced`) : journalise TOUS les paquets sans filtrage de bruit.
 */
export class PacketLogger {
  private mode: LogMode = 'off';
  private readonly simpleBlacklist: Set<string>;
  private readonly whitelist: Set<string>;
  private substringFilter: string | null = null;

  private readonly logFilePath: string;
  private stream: fs.WriteStream | null = null;
  private windowOpened: boolean = false;

  constructor(
    initialBlacklist: readonly string[] = DEFAULT_SIMPLE_BLACKLIST,
    logFilePath?: string
  ) {
    this.simpleBlacklist = new Set(initialBlacklist);
    this.whitelist = new Set();
    this.logFilePath = logFilePath ?? path.resolve(process.cwd(), 'logs', 'packets.log');
  }

  public isEnabled(): boolean {
    return this.mode !== 'off';
  }

  public getMode(): LogMode {
    return this.mode;
  }

  public getSubstringFilter(): string | null {
    return this.substringFilter;
  }

  public getLogFilePath(): string {
    return this.logFilePath;
  }

  /**
   * Active/désactive le logger (rétrocompatible avec `setEnabled(boolean)`).
   */
  public setEnabled(enabled: boolean): void {
    this.setMode(enabled ? 'simple' : 'off');
  }

  /**
   * Change le mode du logger (`off`, `simple`, `advanced`) et ouvre une fenêtre CMD dédiée si besoin.
   */
  public setMode(newMode: LogMode): void {
    const wasOff = this.mode === 'off';
    this.mode = newMode;

    if (newMode === 'off') {
      this.writeLine('=== [PacketLogger] Journalisation DÉSACTIVÉE ===');
      return;
    }

    this.ensureStream();

    if (wasOff) {
      this.openLogWindow();
    }

    const modeLabel =
      newMode === 'advanced'
        ? 'AVANCÉ (tous les paquets sans filtre de bruit)'
        : 'SIMPLE (paquets utiles uniquement, bruit filtré)';
    const filterInfo = this.substringFilter ? ` | Filtre actif: "${this.substringFilter}"` : '';
    this.writeLine(`=== [PacketLogger] Mode ${modeLabel}${filterInfo} ===`);
  }

  /**
   * Définit un filtre rapide par sous-chaîne sur le nom du paquet (ex: `inventory`, `item_stack`, `form`).
   * Passer `null` ou `''` pour réinitialiser.
   */
  public setSubstringFilter(filter: string | null): void {
    const cleaned = filter?.trim().toLowerCase() ?? '';
    this.substringFilter = cleaned.length > 0 ? cleaned : null;

    if (this.isEnabled()) {
      this.writeLine(
        this.substringFilter
          ? `=== [PacketLogger] Filtre appliqué : "*${this.substringFilter}*" ===`
          : '=== [PacketLogger] Filtre personnalisé supprimé ==='
      );
    }
  }

  public addToBlacklist(packetName: string): void {
    this.simpleBlacklist.add(packetName);
  }

  public removeFromBlacklist(packetName: string): void {
    this.simpleBlacklist.delete(packetName);
  }

  public getBlacklist(): string[] {
    return Array.from(this.simpleBlacklist);
  }

  public addToWhitelist(packetName: string): void {
    this.whitelist.add(packetName);
  }

  public removeFromWhitelist(packetName: string): void {
    this.whitelist.delete(packetName);
  }

  public clearWhitelist(): void {
    this.whitelist.clear();
  }

  public getWhitelist(): string[] {
    return Array.from(this.whitelist);
  }

  /**
   * Détermine si un paquet doit être journalisé selon le mode (`simple` vs `advanced`) et les filtres actifs.
   */
  public shouldLog(packetName: string): boolean {
    if (this.mode === 'off') return false;

    if (this.substringFilter && !packetName.toLowerCase().includes(this.substringFilter)) {
      return false;
    }

    if (this.whitelist.size > 0) {
      return this.whitelist.has(packetName);
    }

    if (this.mode === 'advanced') {
      return true;
    }

    return !this.simpleBlacklist.has(packetName);
  }

  /**
   * Journalise un paquet intercepté dans la fenêtre CMD dédiée (via le fichier de log suivi en temps réel).
   */
  public log(
    direction: PacketDirection,
    packetName: string,
    params: Record<string, unknown>,
    canceled: boolean = false
  ): void {
    if (!this.shouldLog(packetName)) return;

    const time = new Date().toISOString().slice(11, 23);
    const arrow = direction === 'serverbound' ? 'C -> S' : 'S -> C';
    const cancelTag = canceled ? ' [CANCELED]' : '';
    const maxLen = this.mode === 'advanced' ? 600 : 220;
    const summary = this.formatParams(params, maxLen);

    this.writeLine(`[${time}] [${arrow}] ${packetName}${cancelTag} ${summary}`);
  }

  /**
   * Ferme proprement le flux de fichier lors de l'arrêt du serveur local.
   */
  public close(): void {
    if (this.stream) {
      this.stream.end();
      this.stream = null;
    }
    this.windowOpened = false;
  }

  private ensureStream(): void {
    if (this.stream) return;
    const dir = path.dirname(this.logFilePath);
    fs.mkdirSync(dir, { recursive: true });
    // Réinitialise le fichier au premier démarrage de la session de logs
    fs.writeFileSync(this.logFilePath, '', 'utf-8');
    this.stream = fs.createWriteStream(this.logFilePath, { flags: 'a', encoding: 'utf-8' });
  }

  private writeLine(line: string): void {
    if (this.stream) {
      this.stream.write(`${line}\n`);
    } else {
      console.log(line);
    }
  }

  /**
   * Ouvre une nouvelle fenêtre de terminal Windows dédiée qui suit `logs/packets.log` en temps réel.
   */
  private openLogWindow(): void {
    if (this.windowOpened) return;
    this.windowOpened = true;

    if (process.platform === 'win32') {
      const escapedPath = this.logFilePath.replace(/'/g, "''");
      const psScript =
        `$Host.UI.RawUI.WindowTitle = 'Bedrock MITM - Packet Logs'; ` +
        `[Console]::OutputEncoding = [System.Text.Encoding]::UTF8; ` +
        `Write-Host '=== Bedrock MITM Packet Logger (Ctrl+C pour fermer cette fenetre) ===' -ForegroundColor Cyan; ` +
        `Get-Content -Path '${escapedPath}' -Wait -Tail 50`;
      const encodedCommand = Buffer.from(psScript, 'utf16le').toString('base64');

      try {
        // Sans argument de titre avant `powershell.exe` : `start` lance directement powershell.exe dans une nouvelle fenêtre
        const child = spawn(
          'cmd.exe',
          ['/c', 'start', 'powershell.exe', '-NoProfile', '-EncodedCommand', encodedCommand],
          {
            detached: true,
            stdio: 'ignore',
            windowsHide: false
          }
        );
        child.unref();
        console.log(`[PacketLogger] Fenêtre de logs dédiée ouverte (${this.logFilePath}).`);
      } catch (err) {
        console.error('[PacketLogger] Impossible d’ouvrir la fenêtre CMD dédiée:', err);
        this.windowOpened = false;
      }
    } else {
      console.log(`[PacketLogger] Logs écrits dans ${this.logFilePath} (utilisez: tail -f "${this.logFilePath}")`);
    }
  }

  private formatParams(params: Record<string, unknown>, maxPayloadLength: number): string {
    try {
      const serialized = JSON.stringify(params, (_key, value: unknown) => {
        if (typeof value === 'bigint') {
          return `${value.toString()}n`;
        }
        if (Buffer.isBuffer(value) || value instanceof Uint8Array) {
          return `<Buffer ${value.byteLength}B>`;
        }
        return value;
      });

      if (!serialized) return '{}';
      if (serialized.length <= maxPayloadLength) {
        return serialized;
      }
      return `${serialized.slice(0, maxPayloadLength)}...`;
    } catch {
      return '[Unserializable Payload]';
    }
  }
}
