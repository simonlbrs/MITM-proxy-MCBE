import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

/**
 * Gère une fenêtre de terminal Windows dédiée affichant en temps réel un tableau de bord
 * (rafraîchi sur place sans défilement infini via un fichier tampon dans `logs/`).
 */
export class LiveConsoleWindow {
  private readonly title: string;
  private readonly filePath: string;
  private opened: boolean = false;
  private lastContent: string = '';

  constructor(title: string, fileName: string) {
    this.title = title;
    this.filePath = path.resolve(process.cwd(), 'logs', fileName);
  }

  public getFilePath(): string {
    return this.filePath;
  }

  /**
   * Ouvre la fenêtre PowerShell dédiée (si pas déjà ouverte) qui rafraîchit l'affichage dès que le fichier change.
   */
  public open(initialText: string): void {
    this.write(initialText);

    if (this.opened) return;
    this.opened = true;

    if (process.platform !== 'win32') {
      console.log(`[ConsoleWindow] ${this.title} -> ${this.filePath}`);
      return;
    }

    const escapedPath = this.filePath.replace(/'/g, "''");
    const escapedTitle = this.title.replace(/'/g, "''");

    // Boucle légère (120 ms) qui ne redessine l'écran que lorsque le contenu du fichier change
    const psScript =
      `$Host.UI.RawUI.WindowTitle = '${escapedTitle}'; ` +
      `[Console]::OutputEncoding = [System.Text.Encoding]::UTF8; ` +
      `$last = ''; ` +
      `while ($true) { ` +
      `  if (Test-Path -LiteralPath '${escapedPath}') { ` +
      `    try { ` +
      `      $txt = [System.IO.File]::ReadAllText('${escapedPath}', [System.Text.Encoding]::UTF8); ` +
      `      if ($txt -ne $last) { ` +
      `        $last = $txt; ` +
      `        Clear-Host; ` +
      `        [Console]::WriteLine($txt); ` +
      `      } ` +
      `    } catch {} ` +
      `  } ` +
      `  Start-Sleep -Milliseconds 120; ` +
      `}`;

    const encodedCommand = Buffer.from(psScript, 'utf16le').toString('base64');

    try {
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
      console.log(`[ConsoleWindow] Fenêtre "${this.title}" ouverte.`);
    } catch (err) {
      console.error(`[ConsoleWindow] Impossible d’ouvrir "${this.title}":`, err);
      this.opened = false;
    }
  }

  /**
   * Met à jour le contenu affiché dans la fenêtre (uniquement si le texte a changé).
   */
  public write(content: string): void {
    if (content === this.lastContent) return;
    this.lastContent = content;

    try {
      fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
      fs.writeFileSync(this.filePath, content, 'utf-8');
    } catch {
      // ignore si le fichier est momentanément verrouillé en lecture par PowerShell
    }
  }

  /**
   * Réinitialise l'état d'ouverture lors de la désactivation du module.
   */
  public markStopped(message: string): void {
    this.write(message);
    this.opened = false;
    this.lastContent = '';
  }
}
