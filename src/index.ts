import 'dotenv/config';
import path from 'node:path';
import { loadConfig, projectRoot } from './config.js';
import { MitmServer } from './core/MitmServer.js';
import { SettingsStore } from './settings/Settings.js';
import { openInBrowser } from './ui/openInBrowser.js';
import { MitmController } from './ui/MitmController.js';
import { UiServer } from './ui/UiServer.js';

/** Appelle `close` une seule fois à l'arrêt du programme (Ctrl+C). */
function closeOnExit(close: () => Promise<void>): void {
  let shuttingDown = false;
  const shutdown = async (signal: string): Promise<void> => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`\n[Index] Signal ${signal} reçu, arrêt propre du serveur local...`);
    try {
      await close();
    } catch (err) {
      console.error('[Index] Erreur pendant la fermeture du serveur local:', err);
    } finally {
      process.exit(0);
    }
  };
  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
}

async function main(): Promise<void> {
  const config = loadConfig();
  const store = new SettingsStore(path.join(projectRoot, 'settings.json'), {
    host: config.host,
    port: config.port,
    version: config.version ?? ''
  });

  // Sans interface : serveur de config.json, réglages des modules enregistrés depuis l'interface
  if (process.argv.includes('--headless')) {
    const mitm = new MitmServer({ ...config, moduleSettings: store.load().modules });
    closeOnExit(() => mitm.stop());
    await mitm.start();
    return;
  }

  const controller = new MitmController(config, store);
  const ui = new UiServer(controller, path.join(projectRoot, 'ui', 'index.html'));
  closeOnExit(async () => {
    await controller.stop();
    await ui.close();
  });

  const url = await ui.listen(Number(process.env.UI_PORT ?? 19180));
  console.log(`[Interface] Ouverte sur ${url}`);
  console.log('[Interface] Gardez cette fenêtre ouverte : la fermer arrête le serveur local.');
  if (!process.argv.includes('--no-open')) openInBrowser(url);
}

main().catch((err) => {
  console.error('[Fatal] Impossible de démarrer Bedrock MITM:', err);
  process.exit(1);
});
