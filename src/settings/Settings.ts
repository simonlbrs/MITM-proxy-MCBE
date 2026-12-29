import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import { isIP } from 'node:net';
import { CropFarmModule, type CropFarmOptions } from '../modules/game/CropFarmModule.js';
import { MiningModule, type MiningOptions } from '../modules/game/MiningModule.js';
import { isCustomizable, type ModuleOptionValues } from '../modules/ModuleOptions.js';
import { createModules } from '../modules/createModules.js';

export interface ServerAddress {
  host: string;
  port: number;
  /** Version Bedrock, ou chaîne vide pour la détection automatique. */
  version: string;
}

export interface FavoriteServer extends ServerAddress {
  id: string;
  name: string;
}

export interface ModuleSettings {
  /** Active le module dès que le joueur arrive sur le serveur. */
  autoStart: boolean;
  /** Présent uniquement pour les modules de farm. */
  farm?: CropFarmOptions;
  /** Présent uniquement pour les modules qui déclarent leurs propres réglages. */
  options?: ModuleOptionValues;
  /** Présent uniquement pour les modules de minage. */
  mining?: MiningOptions;
}

export type ModuleSettingsMap = Record<string, ModuleSettings>;

export interface Settings {
  server: ServerAddress;
  favorites: FavoriteServer[];
  modules: ModuleSettingsMap;
}

export const FARM_LIMITS = {
  ticksBetweenBreaks: { min: 0.5, max: 20, step: 0.5 },
  range: { min: 1, max: 8, step: 0.5 }
} as const;

export const MINING_LIMITS = {
  blocksPerSecond: { min: 0.5, max: 20, step: 0.5 },
  range: { min: 1, max: 8, step: 0.5 }
} as const;

/** Erreur de saisie, à afficher telle quelle dans l'interface. */
export class SettingsError extends Error {}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' ? (value as Record<string, unknown>) : {};
}

/** Valide une adresse : IPv4 ou nom de domaine, avec un port éventuel (`play.exemple.com:19132`). */
export function parseServer(value: unknown): ServerAddress {
  const raw = asRecord(value);
  let host = String(raw.host ?? '').trim().replace(/^[a-z]+:\/\//i, '').replace(/\/.*$/, '');
  let port = Number(raw.port ?? 19132);

  const withPort = /^([^:]+):(\d+)$/.exec(host);
  if (withPort) {
    host = withPort[1]!;
    port = Number(withPort[2]);
  }

  if (!host) throw new SettingsError("Entrez l'adresse ou l'IP du serveur.");
  const looksLikeIp = /^[\d.]+$/.test(host);
  const validName = /^(?=.{1,253}$)[a-z0-9_]([a-z0-9_-]*[a-z0-9])?(\.[a-z0-9_]([a-z0-9_-]*[a-z0-9])?)*$/i;
  if (looksLikeIp ? isIP(host) !== 4 : !validName.test(host)) {
    throw new SettingsError(`"${host}" n'est pas une adresse valide. Exemple : play.exemple.com ou 192.168.1.20`);
  }
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new SettingsError('Le port doit être un nombre entre 1 et 65535.');
  }

  const version = String(raw.version ?? '').trim();
  return { host, port, version: /^[\d.]*$/.test(version) ? version : '' };
}

/** Garde les choix connus. Une sélection absente ou vide revient à tout sélectionner. */
function pickKnown<T extends string>(value: unknown, available: readonly T[]): readonly T[] {
  const wanted: unknown[] = Array.isArray(value) ? value : [];
  const known = available.filter((item) => wanted.includes(item));
  return known.length > 0 ? known : available;
}

function clampStep(value: unknown, limit: { min: number; max: number; step: number }, fallback: number): number {
  const n = typeof value === 'number' && Number.isFinite(value) ? value : fallback;
  return Math.min(limit.max, Math.max(limit.min, Math.round(n / limit.step) * limit.step));
}

/** Complète et borne les réglages des modules. Un module inconnu est ignoré. */
export function parseModules(value: unknown): ModuleSettingsMap {
  const raw = asRecord(value);
  const result: ModuleSettingsMap = {};

  for (const module of createModules()) {
    const entry = asRecord(raw[module.name]);
    const settings: ModuleSettings = { autoStart: entry.autoStart === true };

    if (module instanceof CropFarmModule) {
      const farm = asRecord(entry.farm);
      const defaults = module.getOptions();
      settings.farm = {
        ticksBetweenBreaks: clampStep(
          farm.ticksBetweenBreaks,
          FARM_LIMITS.ticksBetweenBreaks,
          defaults.ticksBetweenBreaks
        ),
        range: clampStep(farm.range, FARM_LIMITS.range, defaults.range),
        crops: pickKnown(farm.crops, module.availableCrops)
      };
    }
    if (isCustomizable(module)) {
      const options = asRecord(entry.options);
      const defaults = module.getCustomOptions();
      settings.options = Object.fromEntries(
        module.customOptions.map((option) => {
          const value = options[option.id];
          const fallback = defaults[option.id]!;
          if (option.type === 'toggle') return [option.id, typeof value === 'boolean' ? value : fallback];
          return [option.id, clampStep(value, option, Number(fallback))];
        })
      );
    }
    if (module instanceof MiningModule) {
      const mining = asRecord(entry.mining);
      const defaults = module.getOptions();
      settings.mining = {
        blocksPerSecond: clampStep(
          // Anciens réglages, enregistrés en ticks par bloc
          mining.blocksPerSecond ?? (typeof mining.ticksPerBlock === 'number' ? 20 / mining.ticksPerBlock : undefined),
          MINING_LIMITS.blocksPerSecond,
          defaults.blocksPerSecond
        ),
        range: clampStep(mining.range, MINING_LIMITS.range, defaults.range),
        targets: pickKnown(
          mining.targets,
          module.availableTargets.map((target) => target.id)
        )
      };
    }
    result[module.name] = settings;
  }
  return result;
}

export function parseFavorites(value: unknown): FavoriteServer[] {
  if (!Array.isArray(value)) return [];
  return value.slice(0, 100).flatMap((item) => {
    try {
      const raw = asRecord(item);
      const server = parseServer(raw);
      return [
        {
          ...server,
          id: typeof raw.id === 'string' && raw.id ? raw.id : randomUUID(),
          name: String(raw.name ?? '').trim().slice(0, 60) || server.host
        }
      ];
    } catch {
      return [];
    }
  });
}

/** Lit et enregistre les réglages de l'interface dans `settings.json`. */
export class SettingsStore {
  constructor(
    private readonly filePath: string,
    private readonly defaultServer: ServerAddress
  ) {}

  public load(): Settings {
    let raw: Record<string, unknown> = {};
    if (fs.existsSync(this.filePath)) {
      try {
        raw = asRecord(JSON.parse(fs.readFileSync(this.filePath, 'utf-8')));
      } catch (err) {
        const backup = `${this.filePath}.invalide`;
        fs.copyFileSync(this.filePath, backup);
        console.warn(`[Settings] settings.json illisible, copié dans ${backup}:`, err);
      }
    }

    let server = this.defaultServer;
    try {
      if (raw.server) server = parseServer(raw.server);
    } catch {
      // Conserve le serveur de config.json
    }
    return { server, favorites: parseFavorites(raw.favorites), modules: parseModules(raw.modules) };
  }

  public save(settings: Settings): void {
    const tmp = `${this.filePath}.tmp`;
    fs.writeFileSync(tmp, `${JSON.stringify(settings, null, 2)}\n`, 'utf-8');
    fs.renameSync(tmp, this.filePath);
  }
}
