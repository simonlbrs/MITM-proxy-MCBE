import type { KeyObject } from 'node:crypto';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import type { Client } from 'bedrock-protocol';
import type { ServerAddress } from '../settings/Settings.js';
import type { NethernetJoinMetadata } from './NethernetHttpBridge.js';

const require = createRequire(import.meta.url);
const JWT = require('jsonwebtoken') as {
  sign: (payload: object, key: KeyObject, options: Record<string, unknown>) => string;
};

/**
 * Transmet au serveur les données de connexion du vrai jeu, sans les champs que `bedrock-protocol` y ajoute :
 * un serveur strict refuse une connexion qui contient trop de champs inconnus.
 * Seuls changent l'adresse du serveur et la plateforme, qui doit correspondre au jeton Xbox du serveur local.
 */
export function sendOriginalClientData(client: Client, clientData: Record<string, unknown>): void {
  const anyClient = client as unknown as {
    options: { host: string; port: number; deviceOS: number };
    clientX509: string;
    clientUserChain: string;
    createClientUserChain: (privateKey: KeyObject) => void;
  };

  anyClient.createClientUserChain = (privateKey) => {
    const { host, port, deviceOS } = anyClient.options;
    anyClient.clientUserChain = JWT.sign(
      { ...clientData, DeviceOS: deviceOS, ServerAddress: `${host}:${port}` },
      privateKey,
      { algorithm: 'ES384', header: { x5u: anyClient.clientX509, typ: undefined }, noTimestamp: true }
    );
  };
}

/** Description d'une connexion sans aucune valeur personnelle : noms et types des champs uniquement. */
export interface LoginDescription {
  server: string;
  serverVersion: string;
  fields: Record<string, string>;
}

export function describeLogin(
  server: ServerAddress,
  meta: NethernetJoinMetadata | null,
  clientData: Record<string, unknown>
): LoginDescription {
  const fields: Record<string, string> = {};
  for (const key of Object.keys(clientData).sort()) {
    const value = clientData[key];
    fields[key] =
      value === null ? 'null'
      : Array.isArray(value) ? `array(${value.length})`
      : typeof value === 'number' ? (Number.isInteger(value) ? 'integer' : 'float')
      : value === '' ? 'string vide'
      : typeof value;
  }
  return {
    server: `${server.host}:${server.port}`,
    serverVersion: meta ? `${meta.version} (protocole ${meta.protocol})` : 'inconnue (RakNet)',
    fields
  };
}

/** Enregistre un diagnostic dans `logs/connexion-refusee.json` quand un serveur refuse la connexion. */
export function reportRefusedLogin(
  refused: LoginDescription,
  reason: string,
  accepted: LoginDescription | null
): void {
  const names = new Set([...Object.keys(refused.fields), ...Object.keys(accepted?.fields ?? {})]);
  const differences = accepted
    ? [...names]
        .filter((name) => refused.fields[name] !== accepted.fields[name])
        .map((name) => `${name}: ${accepted.fields[name] ?? 'absent'} (accepté) / ${refused.fields[name] ?? 'absent'} (refusé)`)
    : [];

  console.error(`[Connexion] Refusée par ${refused.server}, version ${refused.serverVersion} : ${reason}`);
  if (accepted) {
    console.error(
      `[Connexion] Différences avec ${accepted.server}, version ${accepted.serverVersion} : ${differences.join(' ; ') || 'aucune'}`
    );
  }

  const file = path.resolve(process.cwd(), 'logs', 'connexion-refusee.json');
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, `${JSON.stringify({ date: new Date().toISOString(), reason, differences, refused, accepted }, null, 2)}\n`);
    console.error(`[Connexion] Diagnostic enregistré dans ${file}`);
  } catch (err) {
    console.error('[Connexion] Diagnostic non enregistré:', err);
  }
}
