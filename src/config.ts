import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { MitmConfig } from './core/MitmServer.js';

export const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/**
 * Charge la configuration depuis `config.json` (ou `config.example.json` par repli)
 * et applique d'éventuelles surcharges issues des variables d'environnement (`.env`).
 */
export function loadConfig(): MitmConfig {
  const configPath = path.join(projectRoot, 'config.json');
  const fallbackPath = path.join(projectRoot, 'config.example.json');

  let fileConfig: Partial<MitmConfig> = {};

  if (fs.existsSync(configPath)) {
    fileConfig = JSON.parse(fs.readFileSync(configPath, 'utf-8')) as Partial<MitmConfig>;
  } else if (fs.existsSync(fallbackPath)) {
    console.warn('[Config] config.json introuvable, utilisation de config.example.json.');
    fileConfig = JSON.parse(fs.readFileSync(fallbackPath, 'utf-8')) as Partial<MitmConfig>;
  }

  const host = process.env.REMOTE_HOST ?? fileConfig.host ?? '127.0.0.1';
  const port = Number(process.env.REMOTE_PORT ?? fileConfig.port ?? 19133);
  const version = process.env.BEDROCK_VERSION ?? fileConfig.version ?? '';
  const offline =
    process.env.OFFLINE_MODE !== undefined
      ? process.env.OFFLINE_MODE.toLowerCase() === 'true'
      : Boolean(fileConfig.offline ?? false);

  const listenHost = process.env.LISTEN_HOST ?? fileConfig.listenHost ?? '0.0.0.0';
  const listenPort = Number(process.env.LISTEN_PORT ?? fileConfig.listenPort ?? 19132);
  const profilesFolder =
    process.env.PROFILES_FOLDER ??
    fileConfig.profilesFolder ??
    path.join(projectRoot, 'profiles');
  const commandPrefix = process.env.COMMAND_PREFIX ?? fileConfig.commandPrefix ?? '.';
  const clientTimeoutMs = Number(
    process.env.CLIENT_TIMEOUT_MS ?? fileConfig.clientTimeoutMs ?? 200
  );

  if (!Number.isInteger(port) || port <= 0 || port > 65535) {
    throw new Error(`Port serveur distant invalide : ${port}`);
  }
  if (!Number.isInteger(listenPort) || listenPort <= 0 || listenPort > 65535) {
    throw new Error(`Port d'écoute local invalide : ${listenPort}`);
  }

  return {
    host,
    port,
    version,
    offline,
    listenHost,
    listenPort,
    profilesFolder,
    commandPrefix,
    clientTimeoutMs
  };
}
