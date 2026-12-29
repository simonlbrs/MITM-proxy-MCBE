import fs from 'node:fs/promises';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { SettingsError } from '../settings/Settings.js';
import type { MitmController } from './MitmController.js';

const MAX_BODY_BYTES = 256 * 1024;

/**
 * Sert l'interface sur `127.0.0.1` uniquement. Les en-têtes `Host` et `Origin` sont vérifiés
 * pour qu'un site ouvert dans le navigateur ne puisse pas piloter le serveur local.
 */
export class UiServer {
  private readonly server: http.Server;
  private port = 0;

  constructor(
    private readonly controller: MitmController,
    private readonly htmlPath: string
  ) {
    this.server = http.createServer((req, res) => {
      this.handle(req, res).catch((err: unknown) => {
        const known = err instanceof SettingsError;
        if (!known) console.error('[Interface] Erreur:', err);
        this.sendJson(res, known ? 400 : 500, {
          error: known ? err.message : "Erreur interne de l'interface. Le détail est dans le journal."
        });
      });
    });
  }

  /** Écoute sur `preferredPort`, ou sur un port libre s'il est déjà pris. Retourne l'adresse de l'interface. */
  public async listen(preferredPort: number): Promise<string> {
    try {
      await this.tryListen(preferredPort);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'EADDRINUSE') throw err;
      await this.tryListen(0);
    }
    this.port = (this.server.address() as AddressInfo).port;
    return `http://127.0.0.1:${this.port}`;
  }

  public async close(): Promise<void> {
    await new Promise<void>((resolve) => {
      this.server.close(() => resolve());
      this.server.closeAllConnections();
    });
  }

  private tryListen(port: number): Promise<void> {
    return new Promise((resolve, reject) => {
      this.server.once('error', reject);
      this.server.listen(port, '127.0.0.1', () => {
        this.server.removeListener('error', reject);
        resolve();
      });
    });
  }

  private async handle(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    const allowedHosts = [`127.0.0.1:${this.port}`, `localhost:${this.port}`];
    const { host = '', origin } = req.headers;
    if (!allowedHosts.includes(host) || (origin && !allowedHosts.includes(origin.replace('http://', '')))) {
      this.sendJson(res, 403, { error: 'Accès refusé.' });
      return;
    }

    const url = new URL(req.url ?? '/', `http://${host}`);
    switch (`${req.method} ${url.pathname}`) {
      case 'GET /': {
        const html = await fs.readFile(this.htmlPath);
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(html);
        return;
      }
      case 'GET /api/setup':
        this.sendJson(res, 200, this.controller.getSetup());
        return;
      case 'GET /api/status':
        this.sendJson(res, 200, this.controller.getStatus(Number(url.searchParams.get('after')) || 0));
        return;
      case 'POST /api/settings':
        this.sendJson(res, 200, this.controller.saveSettings(await this.readJson(req)));
        return;
      case 'POST /api/start':
        this.controller.start(await this.readJson(req));
        this.sendJson(res, 202, {});
        return;
      case 'POST /api/stop':
        await this.readJson(req);
        await this.controller.stop();
        this.sendJson(res, 200, {});
        return;
      default:
        this.sendJson(res, 404, { error: 'Page introuvable.' });
    }
  }

  private async readJson(req: http.IncomingMessage): Promise<Record<string, unknown>> {
    // Un formulaire d'un autre site ne peut pas envoyer ce type de contenu sans autorisation
    if (!req.headers['content-type']?.startsWith('application/json')) {
      throw new SettingsError('Requête invalide.');
    }
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of req as AsyncIterable<Buffer>) {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) throw new SettingsError('Requête trop volumineuse.');
      chunks.push(chunk);
    }
    try {
      const parsed: unknown = JSON.parse(Buffer.concat(chunks).toString('utf-8') || '{}');
      if (parsed && typeof parsed === 'object') return parsed as Record<string, unknown>;
    } catch {
      // Traité ci-dessous
    }
    throw new SettingsError('Requête invalide.');
  }

  private sendJson(res: http.ServerResponse, status: number, body: unknown): void {
    if (res.headersSent) return;
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify(body));
  }
}
