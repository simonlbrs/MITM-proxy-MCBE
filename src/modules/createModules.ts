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

/** Modules personnels de `src/private/`, exclu de Git. Le programme fonctionne aussi sans ce dossier. */
async function loadPrivateModules(): Promise<() => BotModule[]> {
  const entry = ['index.ts', 'index.js']
    .map((file) => new URL(`../private/${file}`, import.meta.url))
    .find((url) => fs.existsSync(url));
  if (!entry) return () => [];
  const { createPrivateModules } = (await import(entry.href)) as { createPrivateModules: () => BotModule[] };
  return createPrivateModules;
}

const createPrivateModules = await loadPrivateModules();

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

/** Liste des modules du serveur local. Un module ajouté ici apparaît en jeu et dans l'interface. */
export function createModules(): BotModule[] {
  return [...createGameModules(), ...createPrivateModules(), ...createDebugModules()];
}
