import fs from 'node:fs';
import type { BotModule } from './BotModule.js';
import { HeldItemModule } from './debug/HeldItemModule.js';
import { LookBlockModule } from './debug/LookBlockModule.js';
import { AutoAllCropsModule } from './game/AutoAllCropsModule.js';
import { AutoBeetrootModule } from './game/AutoBeetrootModule.js';
import { AutoCarrotModule } from './game/AutoCarrotModule.js';
import { AutoNetherWartModule } from './game/AutoNetherWartModule.js';
import { AutoPotatoModule } from './game/AutoPotatoModule.js';
import { AutoWheatModule } from './game/AutoWheatModule.js';
import { MiningModule } from './game/MiningModule.js';
import { matchesServer, type ServerModules } from './ServerModules.js';

const privateFolder = new URL('../private/', import.meta.url);

/** Charge chaque dossier de `src/private/`, exclu de Git. Le programme fonctionne aussi sans aucun d'eux. */
async function loadServerModules(): Promise<Array<ServerModules & { id: string }>> {
  if (!fs.existsSync(privateFolder)) return [];
  const servers: Array<ServerModules & { id: string }> = [];
  for (const { name: id } of fs.readdirSync(privateFolder, { withFileTypes: true }).filter((e) => e.isDirectory())) {
    const entry = ['index.ts', 'index.js']
      .map((file) => new URL(`${encodeURIComponent(id)}/${file}`, privateFolder))
      .find((url) => fs.existsSync(url));
    if (!entry) continue;
    const { serverModules } = (await import(entry.href)) as { serverModules: ServerModules };
    servers.push({ id, ...serverModules });
  }
  return servers;
}

/** Serveurs qui ont leurs propres modules. `id` est le nom de leur dossier. */
export const dedicatedServers = await loadServerModules();

/** Récolte et minage. */
function createGameModules(): BotModule[] {
  return [
    new AutoAllCropsModule(),
    new AutoPotatoModule(),
    new AutoCarrotModule(),
    new AutoBeetrootModule(),
    new AutoWheatModule(),
    new AutoNetherWartModule(),
    new MiningModule()
  ];
}

/** Inspection du jeu, sans aucune action. */
function createDebugModules(): BotModule[] {
  return [new LookBlockModule(), new HeldItemModule()];
}

/**
 * Modules disponibles sur un serveur : ceux de base et ceux qui lui sont réservés.
 * Sans adresse, retourne les modules de tous les serveurs.
 */
export function createModules(host?: string): BotModule[] {
  const servers = dedicatedServers.filter((server) => host === undefined || matchesServer(server, host));
  return [...createGameModules(), ...servers.flatMap((server) => server.createModules()), ...createDebugModules()];
}
