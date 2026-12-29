import { createRequire } from 'node:module';
import { format } from 'node:util';
import { MitmServer, type AuthCode, type MitmConfig } from '../core/MitmServer.js';
import { CropFarmModule } from '../modules/game/CropFarmModule.js';
import { MiningModule } from '../modules/game/MiningModule.js';
import { isCustomizable } from '../modules/ModuleOptions.js';
import { createModules, dedicatedServers } from '../modules/createModules.js';
import {
  FARM_LIMITS,
  MINING_LIMITS,
  parseFavorites,
  parseModules,
  parseServer,
  SettingsError,
  type ServerAddress,
  type Settings,
  type SettingsStore
} from '../settings/Settings.js';
import { CROP_LABELS } from '../state/WorldTracker.js';

const require = createRequire(import.meta.url);
const { Versions } = require('bedrock-protocol/src/options') as { Versions: Record<string, number> };

export type MitmStatus = 'stopped' | 'starting' | 'running' | 'stopping';

interface LogLine {
  id: number;
  level: 'info' | 'warn' | 'error';
  text: string;
}

/** Relie l'interface au serveur local : réglages, démarrage, arrêt, état et journal. */
export class MitmController {
  private settings: Settings;
  private mitm: MitmServer | null = null;
  private status: MitmStatus = 'stopped';
  private error: string | null = null;
  private authCode: AuthCode | null = null;
  private runningServer: ServerAddress | null = null;
  private readonly logs: LogLine[] = [];
  private nextLogId = 1;

  constructor(
    private readonly baseConfig: MitmConfig,
    private readonly store: SettingsStore
  ) {
    this.settings = store.load();
    this.captureConsole();
  }

  /** Données nécessaires à l'affichage initial. */
  public getSetup(): Record<string, unknown> {
    return {
      settings: this.settings,
      limits: { farm: FARM_LIMITS, mining: MINING_LIMITS },
      versions: Object.keys(Versions).slice(-12).sort((a, b) => Versions[b]! - Versions[a]!),
      dedicatedServers: dedicatedServers.map((server) => ({
        id: server.id,
        name: server.name,
        hosts: server.hosts,
        modules: server.createModules().map((module) => module.name)
      })),
      modules: createModules().map((module) => ({
        name: module.name,
        description: module.description,
        crops:
          module instanceof CropFarmModule
            ? module.availableCrops.map((id) => ({ id, label: CROP_LABELS[id] }))
            : null,
        miningTargets: module instanceof MiningModule ? module.availableTargets : null,
        customOptions: isCustomizable(module) ? module.customOptions : []
      }))
    };
  }

  /** État courant, avec les lignes de journal plus récentes que `afterLogId`. */
  public getStatus(afterLogId: number): Record<string, unknown> {
    const player = this.mitm?.getActivePlayer() ?? null;
    return {
      status: this.status,
      error: this.error,
      authCode: this.authCode,
      server: this.mitm?.getCurrentServer() ?? this.runningServer,
      listenPort: this.baseConfig.listenPort,
      player: player ? (player.profile?.name ?? 'Joueur') : null,
      activeModules: this.mitm?.modules.getActive().map((module) => module.name) ?? [],
      logs: this.logs.filter((line) => line.id > afterLogId)
    };
  }

  /** Enregistre favoris et modules, et le serveur s'il est valide. Les modules changent aussi en cours de partie. */
  public saveSettings(body: Record<string, unknown>): Settings {
    let server = this.settings.server;
    try {
      server = parseServer(body.server);
    } catch (err) {
      // Adresse en cours de saisie : on garde la dernière valide, le démarrage signalera l'erreur
      if (!(err instanceof SettingsError)) throw err;
    }
    this.settings = {
      server,
      favorites: parseFavorites(body.favorites),
      modules: parseModules(body.modules)
    };
    this.store.save(this.settings);
    this.mitm?.applyModuleSettings(this.settings.modules);
    return this.settings;
  }

  /** Démarre le serveur local en arrière-plan ; l'interface suit la progression avec `getStatus`. */
  public start(body: Record<string, unknown>): void {
    if (this.status !== 'stopped') {
      throw new SettingsError('Le serveur local est déjà lancé.');
    }
    const server = parseServer(body.server);
    this.saveSettings(body);

    this.status = 'starting';
    this.error = null;
    this.runningServer = server;
    const mitm = new MitmServer({
      ...this.baseConfig,
      ...server,
      moduleSettings: this.settings.modules,
      onAuthCode: (code) => {
        this.authCode = code;
      }
    });
    this.mitm = mitm;

    void mitm.start().then(
      () => {
        this.status = 'running';
      },
      async (err: unknown) => {
        console.error('[Interface] Démarrage impossible:', err instanceof Error ? err.message : err);
        await mitm.stop().catch(() => undefined);
        this.reset();
        this.error = this.describeError(err);
      }
    );
  }

  public async stop(): Promise<void> {
    if (this.status !== 'running' || !this.mitm) return;
    this.status = 'stopping';
    try {
      await this.mitm.stop();
      console.log('[Interface] Serveur local arrêté.');
    } finally {
      this.reset();
    }
  }

  private reset(): void {
    this.mitm = null;
    this.status = 'stopped';
    this.authCode = null;
    this.runningServer = null;
  }

  private describeError(err: unknown): string {
    const code = (err as NodeJS.ErrnoException | null)?.code;
    if (code === 'EADDRINUSE') {
      return `Le port ${this.baseConfig.listenPort} est déjà utilisé. Fermez l'autre instance de Bedrock MITM ou le serveur Minecraft ouvert sur ce PC, puis relancez.`;
    }
    return err instanceof Error ? err.message : String(err);
  }

  /** Copie la console dans le journal de l'interface. */
  private captureConsole(): void {
    const levels = { log: 'info', warn: 'warn', error: 'error' } as const;
    for (const method of ['log', 'warn', 'error'] as const) {
      const original = console[method].bind(console);
      console[method] = (...args: unknown[]) => {
        original(...args);
        this.logs.push({ id: this.nextLogId++, level: levels[method], text: format(...args).trim().slice(0, 2000) });
        if (this.logs.length > 300) this.logs.shift();
      };
    }
  }
}
