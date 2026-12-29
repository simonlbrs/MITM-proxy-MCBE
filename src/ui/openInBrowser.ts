import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

/** Ouvre l'interface dans une fenêtre Edge dédiée sous Windows, sinon dans le navigateur par défaut. */
export function openInBrowser(url: string): void {
  const [command, args] = getOpenCommand(url);
  const child = spawn(command, args, { detached: true, stdio: 'ignore' });
  child.on('error', () => console.log(`[Interface] Ouvrez ${url} dans votre navigateur.`));
  child.unref();
}

function getOpenCommand(url: string): [string, string[]] {
  if (process.platform === 'darwin') return ['open', [url]];
  if (process.platform !== 'win32') return ['xdg-open', [url]];

  const edge = [process.env['ProgramFiles(x86)'], process.env.ProgramFiles]
    .filter((dir): dir is string => Boolean(dir))
    .map((dir) => path.join(dir, 'Microsoft', 'Edge', 'Application', 'msedge.exe'))
    .find((file) => fs.existsSync(file));
  if (edge) return [edge, [`--app=${url}`, '--window-size=1180,900']];
  return ['cmd.exe', ['/c', 'start', '', url]];
}
