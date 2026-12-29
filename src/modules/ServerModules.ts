import type { BotModule } from './BotModule.js';

/** Modules réservés à un serveur, déclarés dans `src/private/<dossier>/index.ts`. */
export interface ServerModules {
  /** Titre de l'onglet dans l'interface. */
  name: string;
  /** Adresses du serveur. Un domaine couvre aussi ses sous-domaines : `exemple.com` vaut pour `play.exemple.com`. */
  hosts: readonly string[];
  createModules(): BotModule[];
}

export function matchesServer({ hosts }: ServerModules, host: string): boolean {
  const address = host.toLowerCase();
  return hosts.some((known) => address === known || address.endsWith(`.${known}`));
}
