import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import { createRequire } from 'node:module';
import path from 'node:path';

const require = createRequire(import.meta.url);

// Modules internes CJS de `nethernet` et `jsonwebtoken` (installés via `bedrock-protocol`)
const JWT = require('jsonwebtoken') as {
  sign: (
    payload: Record<string, unknown>,
    secretOrPrivateKey: crypto.KeyObject,
    options: Record<string, unknown>
  ) => string;
};

const { SignalStructure, SignalType } = require('nethernet/src/signalling') as {
  SignalStructure: new (
    type: string,
    connectionId: bigint,
    data: string,
    networkId?: bigint
  ) => {
    type: string;
    connectionId: bigint;
    data: string;
    networkId?: bigint;
  };
  SignalType: {
    ConnectRequest: string;
    ConnectResponse: string;
    CandidateAdd: string;
    ConnectError: string;
  };
};

const { attachIdentity } = require('nethernet/src/identity') as {
  attachIdentity: (
    sdp: string,
    identity: { privateKey: crypto.KeyObject; token: string; domain?: string }
  ) => string;
};

/**
 * Réponse JSON retournée par `GET /v1/join` sur un serveur Bedrock 1.26+ utilisant NetherNet HTTP Signaling.
 */
export interface NethernetJoinMetadata {
  dataVersion: number;
  name: string;
  protocol: number;
  version: string;
  level: string;
  players: number;
  maxPlayers: number;
  gameType: number;
  editor: boolean;
  hardcore: boolean;
  onlineAuth: boolean;
  selfSignedAuth: boolean;
  nonce: string;
  transportLayer: number;
  connection: number;
}

export interface NethernetRawServer {
  networkId: bigint;
  acceptTimeoutMs?: number;
  webrtc?: {
    RTCPeerConnection: new (config?: Record<string, unknown>) => unknown;
    resolveIceServers?: unknown;
  };
  connections: Map<
    bigint,
    {
      close: (reason?: string) => void;
      rtcConnection?: {
        connectionState?: string;
        iceConnectionState?: string;
      };
    }
  >;
  handleOffer: (
    signal: InstanceType<typeof SignalStructure>,
    respond: (outSignal: InstanceType<typeof SignalStructure>) => void
  ) => Promise<void>;
}

/**
 * Configure le serveur NetherNet local pour :
 * 1. Inclure systématiquement `127.0.0.1` dans les candidats ICE WebRTC (`iceAdditionalHostAddresses`),
 *    indispensable sous Windows pour la connexion loopback UWP (`127.0.0.1:19132`).
 * 2. Porter le délai d'acceptation WebRTC de 5s à 60s afin de laisser le temps à l'utilisateur
 *    de valider la boîte de dialogue "Confirmation de confiance du serveur" (TOFU) dans Minecraft.
 */
export function configureLocalNethernetServer(nethernetServer: NethernetRawServer): void {
  nethernetServer.acceptTimeoutMs = 60_000;

  if (nethernetServer.webrtc?.RTCPeerConnection) {
    const BasePeerConnection = nethernetServer.webrtc.RTCPeerConnection;
    const PatchedPeerConnection = class extends (BasePeerConnection as any) {
      constructor(config: Record<string, unknown> = {}) {
        const existing = Array.isArray(config.iceAdditionalHostAddresses)
          ? (config.iceAdditionalHostAddresses as string[])
          : [];
        super({
          ...config,
          iceAdditionalHostAddresses: Array.from(new Set(['127.0.0.1', ...existing]))
        });
      }

      setLocalDescription(description: unknown) {
        // NetherNet n'utilise que des DataChannels SCTP (aucun média SRTP)
        for (const dtls of (this as any).dtlsTransports ?? []) {
          dtls.srtpProfiles = [];
        }
        return super.setLocalDescription(description);
      }
    };
    nethernetServer.webrtc = {
      ...nethernetServer.webrtc,
      RTCPeerConnection: PatchedPeerConnection as unknown as typeof BasePeerConnection
    };
  }
}

export interface NethernetRawClient {
  networkId: bigint;
  pingInterval?: NodeJS.Timeout;
  inactivityTimeoutMs?: number;
  on?: (event: 'connected' | 'disconnect', listener: (id: unknown, reason?: string) => void) => unknown;
  identity?: { privateKey: crypto.KeyObject; token: string; domain?: string };
  webrtc?: {
    RTCPeerConnection: new (config?: Record<string, unknown>) => unknown;
    resolveIceServers?: unknown;
  };
  signalHandler: (signal: InstanceType<typeof SignalStructure>) => void;
  handleSignal: (signal: InstanceType<typeof SignalStructure>) => void;
}

/**
 * Teste si le serveur distant expose l'endpoint HTTP NetherNet `GET /v1/join` (standard Bedrock 1.26.50+).
 */
export async function probeRemoteNethernetHttp(
  host: string,
  port: number,
  timeoutMs: number = 2500
): Promise<NethernetJoinMetadata | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(`http://${host}:${port}/v1/join`, {
      method: 'GET',
      headers: { 'User-Agent': 'libhttpclient/1.0.0.0' },
      signal: controller.signal
    });
    if (!res.ok) return null;
    const data = (await res.json()) as Partial<NethernetJoinMetadata>;
    if (typeof data.protocol === 'number' && typeof data.version === 'string') {
      return data as NethernetJoinMetadata;
    }
    return null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Crée une identité ECDSA P-384 auto-signée (TOFU) persistée dans `./profiles/mitm-nethernet-key.pem`
 * afin que le client Minecraft Bedrock conserve la confiance cryptographique (Trust On First Use) du serveur local.
 */
export function loadOrCreateServerIdentity(profilesDir: string): {
  privateKey: crypto.KeyObject;
  publicKeyBase64: string;
  createToken: () => string;
} {
  fs.mkdirSync(profilesDir, { recursive: true });
  const keyPath = path.join(profilesDir, 'mitm-nethernet-key.pem');
  // Clé enregistrée sous un ancien nom : la garder, Minecraft lui fait déjà confiance
  const previousKey = fs.readdirSync(profilesDir).find((file) => file.endsWith('-nethernet-key.pem'));
  if (previousKey && !fs.existsSync(keyPath)) fs.renameSync(path.join(profilesDir, previousKey), keyPath);

  let privateKey: crypto.KeyObject;
  if (fs.existsSync(keyPath)) {
    const pem = fs.readFileSync(keyPath, 'utf-8');
    privateKey = crypto.createPrivateKey(pem);
  } else {
    const pair = crypto.generateKeyPairSync('ec', { namedCurve: 'secp384r1' });
    privateKey = pair.privateKey;
    const pem = privateKey.export({ format: 'pem', type: 'sec1' }).toString();
    fs.writeFileSync(keyPath, pem, { encoding: 'utf-8', mode: 0o600 });
  }

  const publicKey = crypto.createPublicKey(privateKey);
  const publicKeyBase64 = publicKey.export({ format: 'der', type: 'spki' }).toString('base64');

  const createToken = (): string =>
    JWT.sign(
      {
        cpk: publicKeyBase64,
        xid: '0',
        xname: 'BedrockMITM',
        identity: '00000000-0000-0000-0000-000000000000',
        leguuid: '00000000-0000-0000-0000-000000000000',
        mid: ''
      },
      privateKey,
      {
        algorithm: 'ES384',
        notBefore: 0,
        issuer: 'self',
        expiresIn: 60 * 60 * 24 * 30,
        audience: 'api://auth-minecraft-services/multiplayer',
        header: { x5u: publicKeyBase64, typ: undefined }
      }
    );

  return { privateKey, publicKeyBase64, createToken };
}

/**
 * Extrait le domaine `idp.domain` attendu dans l'attribut SDP `a=identity` depuis le claim `iss` du JWT.
 * Indispensable pour les serveurs NetherNet stricts (ex: Axolotl-PM / PocketMine-MP) qui rejettent un `domain` vide.
 */
function extractDomainFromToken(token: string): string {
  try {
    const parts = token.split('.');
    if (parts.length >= 2) {
      const payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf-8')) as {
        iss?: string;
      };
      if (typeof payload.iss === 'string' && payload.iss.length > 0) {
        if (payload.iss.startsWith('http://') || payload.iss.startsWith('https://')) {
          return new URL(payload.iss).hostname;
        }
        return payload.iss;
      }
    }
  } catch {
    // repli par défaut ci-dessous
  }
  return 'authorization.franchise.minecraft-services.net';
}

type PeerConnectionClass = new (config?: Record<string, unknown>) => any;

interface UpstreamWebRTC {
  RTCPeerConnection: PeerConnectionClass;
  resolveIceServers?: unknown;
  onCreate?: (connection: any) => void;
}

/**
 * Moteur WebRTC de la liaison vers les serveurs distants : `libwebrtc` (celui de Chrome) s'il est installé,
 * car il accepte plus de serveurs, sinon Werift. `WEBRTC_BACKEND=werift` force ce dernier.
 */
function createUpstreamWebRTC(): { backend: 'libwebrtc' | 'werift'; webrtc: UpstreamWebRTC } {
  const { getWebRTC } = require('nethernet/src/webrtc') as { getWebRTC: (backend: string) => UpstreamWebRTC };

  if (process.env.WEBRTC_BACKEND !== 'werift') {
    try {
      const Base = getWebRTC('wrtc').RTCPeerConnection;
      const webrtc: UpstreamWebRTC = {
        RTCPeerConnection: class extends Base {
          constructor(config?: Record<string, unknown>) {
            super(config);
            webrtc.onCreate?.(this);
          }

          /** L'offre part en une seule requête HTTP : attend que toutes les adresses locales y figurent. */
          async setLocalDescription(description: unknown): Promise<void> {
            await super.setLocalDescription(description);
            for (let i = 0; i < 100 && (this as any).iceGatheringState !== 'complete'; i++) {
              await new Promise((resolve) => setTimeout(resolve, 20));
            }
          }
        } as PeerConnectionClass
      };
      return { backend: 'libwebrtc', webrtc };
    } catch {
      console.warn('[NetherNet] Moteur libwebrtc absent : lancez "npm install". Certains serveurs seront inaccessibles.');
    }
  }

  const werift = getWebRTC('werift');
  const Base = werift.RTCPeerConnection;
  const webrtc: UpstreamWebRTC = {
    ...werift,
    RTCPeerConnection: class extends Base {
      constructor(config?: Record<string, unknown>) {
        super(config);
        webrtc.onCreate?.(this);
      }

      /**
       * NetherNet n'utilise que des DataChannels, mais les serveurs diffèrent sur l'extension DTLS `use_srtp` :
       * - Pion (Go) la propose et coupe avec une alerte `InsufficientSecurity` si on n'y répond pas ;
       * - libdatachannel (Axolotl-PM) ne la propose pas, et Werift lève alors "need srtpProfile".
       * Les profils restent donc négociables, mais la session SRTP, inutile ici, n'est jamais ouverte.
       */
      setLocalDescription(description: unknown) {
        for (const dtls of (this as any).dtlsTransports ?? []) {
          dtls.startSrtp = () => undefined;
        }
        return super.setLocalDescription(description);
      }
    } as PeerConnectionClass
  };
  return { backend: 'werift', webrtc };
}

/** Suit l'ouverture de la liaison et enregistre `logs/liaison-echouee.json` si elle échoue. */
class LinkReport {
  public answer: string | null = null;
  private readonly startedAt = Date.now();
  private readonly steps: string[] = [];
  private pathFound = false;
  private done = false;

  constructor(
    private readonly server: string,
    private readonly backend: string
  ) {}

  public watch(connection: any): void {
    for (const [event, property] of [
      ['iceconnectionstatechange', 'iceConnectionState'],
      ['connectionstatechange', 'connectionState']
    ] as const) {
      connection.addEventListener(event, () => {
        const state = String(connection[property]);
        if (property === 'iceConnectionState' && this.answer && /connected|completed/.test(state)) {
          this.pathFound = true;
        }
        if (this.steps.length < 40) this.steps.push(`${Date.now() - this.startedAt} ms ${property} ${state}`);
      });
    }
  }

  public succeed(): void {
    this.done = true;
  }

  public fail(reason: string): void {
    if (this.done) return;
    this.done = true;

    const step = !this.answer
      ? 'le serveur n’a pas répondu à la demande de connexion'
      : reason === 'connecterror:13'
        ? 'la réponse du serveur n’a pas pu être lue'
        : this.pathFound
          ? 'le serveur a été joint, mais le canal chiffré ne s’est pas ouvert'
          : 'aucun chemin réseau trouvé vers le serveur (pare-feu ou adresse injoignable)';
    console.error(`[NetherNet] Lien impossible avec ${this.server} (${reason}, ${this.backend}) : ${step}.`);

    // Masque l'identité et les secrets de session présents dans la réponse
    const answer = this.answer
      ?.split(/\r?\n/)
      .map((line) => line.replace(/^(a=(?:identity|ice-pwd|ice-ufrag|fingerprint:\S+))[: ].*/, '$1 (masqué)'));
    const file = path.resolve(process.cwd(), 'logs', 'liaison-echouee.json');
    try {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      const { server, backend, steps } = this;
      fs.writeFileSync(
        file,
        `${JSON.stringify({ date: new Date().toISOString(), server, backend, reason, step, steps, answer }, null, 2)}\n`
      );
    } catch (err) {
      console.error('[NetherNet] Diagnostic non enregistré:', err);
    }
  }
}

/**
 * Configure un `NethernetRawClient` (amont) pour négocier sa session WebRTC via `POST http://host:port/v1/join/{networkId}`
 * au lieu du broadcast LAN UDP 7551, et garantit un `idp.domain` non vide dans `a=identity`.
 */
export function attachUpstreamHttpSignaling(
  nethClient: NethernetRawClient,
  remoteHost: string,
  remotePort: number,
  onError: (err: Error) => void
): void {
  if (nethClient.pingInterval) {
    clearInterval(nethClient.pingInterval);
  }
  // 5 s par défaut : trop court pour un serveur lent ou qui annonce plusieurs adresses
  nethClient.inactivityTimeoutMs = 15_000;

  const { backend, webrtc } = createUpstreamWebRTC();
  nethClient.webrtc = webrtc;
  const report = new LinkReport(`${remoteHost}:${remotePort}`, backend);
  webrtc.onCreate = (connection) => report.watch(connection);
  nethClient.on?.('connected', () => report.succeed());
  nethClient.on?.('disconnect', (_id, reason) => report.fail(reason ?? 'fermé'));

  // Intercepte l'assignation de `nethClient.identity` effectuée par bedrock-protocol afin d'injecter `domain`
  let currentIdentity = nethClient.identity;
  Object.defineProperty(nethClient, 'identity', {
    configurable: true,
    enumerable: true,
    get() {
      return currentIdentity;
    },
    set(value: { privateKey: crypto.KeyObject; token: string; domain?: string } | undefined) {
      if (value && !value.domain && value.token) {
        currentIdentity = {
          ...value,
          domain: extractDomainFromToken(value.token)
        };
      } else {
        currentIdentity = value;
      }
    }
  });

  nethClient.signalHandler = (sig) => {
    // En mode HTTP Signaling (Full ICE sans Trickle), tous les candidats ICE sont déjà inclus dans l'offre CONNECTREQUEST
    if (sig.type !== SignalType.ConnectRequest) {
      return;
    }

    const url = `http://${remoteHost}:${remotePort}/v1/join/${nethClient.networkId.toString()}`;
    void (async () => {
      try {
        const res = await fetch(url, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/sdp',
            'User-Agent': 'libhttpclient/1.0.0.0'
          },
          body: sig.data,
          signal: AbortSignal.timeout(15_000)
        });

        const bodyText = await res.text();
        if (!res.ok) {
          throw new Error(
            `Échec signalisation HTTP NetherNet (${res.status} ${res.statusText}): ${bodyText.slice(0, 200)}`
          );
        }

        report.answer = bodyText;
        const responseSignal = new SignalStructure(
          SignalType.ConnectResponse,
          sig.connectionId,
          bodyText,
          sig.networkId
        );
        nethClient.handleSignal(responseSignal);
      } catch (err) {
        onError(err instanceof Error ? err : new Error(String(err)));
      }
    })();
  };
}

/**
 * Génère un jeton `a=identity` auto-signé si le client amont se connecte en mode `offline: true` à un serveur NetherNet HTTP.
 */
export function ensureOfflineClientIdentity(
  bedrockClient: {
    ecdhKeyPair?: { privateKey: crypto.KeyObject };
    clientX509?: string;
    multiplayerToken?: string;
    profile?: { xuid?: string | number; uuid?: string; name?: string };
    username?: string;
  },
  nethClient: NethernetRawClient
): void {
  if (bedrockClient.multiplayerToken || !bedrockClient.ecdhKeyPair || !bedrockClient.clientX509) {
    return;
  }
  const uuid = bedrockClient.profile?.uuid ?? crypto.randomUUID();
  const token = JWT.sign(
    {
      cpk: bedrockClient.clientX509,
      xid: String(bedrockClient.profile?.xuid ?? '0'),
      xname: bedrockClient.username ?? bedrockClient.profile?.name ?? 'Player',
      identity: uuid,
      leguuid: uuid,
      mid: ''
    },
    bedrockClient.ecdhKeyPair.privateKey,
    {
      algorithm: 'ES384',
      notBefore: 0,
      issuer: 'self',
      expiresIn: 3600,
      audience: 'api://auth-minecraft-services/multiplayer',
      header: { x5u: bedrockClient.clientX509, typ: undefined }
    }
  );
  bedrockClient.multiplayerToken = token;
  nethClient.identity = {
    privateKey: bedrockClient.ecdhKeyPair.privateKey,
    token,
    domain: 'self'
  };
}

/**
 * Serveur HTTP local implémentant `GET /v1/join` et `POST /v1/join/{networkId}` sur le port TCP du serveur local
 * (ex: `127.0.0.1:19132`), permettant à Minecraft Bedrock 1.26+ de rejoindre le serveur local depuis l'onglet Serveurs
 * sans erreur "Terracotta" (et sans conflit avec le port UDP 7551 occupé par Minecraft local).
 */
export class DownstreamNethernetHttpServer {
  private httpServer: http.Server | null = null;
  private lastClientHost: string | null = null;
  private readonly host: string;
  private readonly port: number;
  private readonly getNethernetServer: () => NethernetRawServer | null;
  private readonly getStatusInfo: () => {
    motd: string;
    levelName: string;
    version: string;
    protocol: number;
    playersOnline: number;
    playersMax: number;
    offline: boolean;
  };
  private readonly identity: ReturnType<typeof loadOrCreateServerIdentity>;
  private readonly nonce: string = crypto.randomBytes(16).toString('hex');

  constructor(options: {
    host: string;
    port: number;
    profilesDir: string;
    getNethernetServer: () => NethernetRawServer | null;
    getStatusInfo: () => {
      motd: string;
      levelName: string;
      version: string;
      protocol: number;
      playersOnline: number;
      playersMax: number;
      offline: boolean;
    };
  }) {
    this.host = options.host;
    this.port = options.port;
    this.getNethernetServer = options.getNethernetServer;
    this.getStatusInfo = options.getStatusInfo;
    this.identity = loadOrCreateServerIdentity(options.profilesDir);
  }

  public async listen(): Promise<void> {
    this.httpServer = http.createServer((req, res) => {
      void this.handleRequest(req, res);
    });

    await new Promise<void>((resolve, reject) => {
      const server = this.httpServer!;
      const onError = (err: Error) => reject(err);
      server.once('error', onError);
      server.listen(this.port, this.host, () => {
        server.removeListener('error', onError);
        resolve();
      });
    });
  }

  public async close(): Promise<void> {
    if (!this.httpServer) return;
    const srv = this.httpServer;
    this.httpServer = null;
    await new Promise<void>((resolve) => {
      srv.close(() => resolve());
      srv.closeAllConnections();
    });
  }

  /** Adresse du serveur local utilisée par le dernier client pour le rejoindre (ex: `127.0.0.1`). */
  public getLastClientHost(): string | null {
    return this.lastClientHost;
  }

  private async handleRequest(
    req: http.IncomingMessage,
    res: http.ServerResponse
  ): Promise<void> {
    const url = new URL(req.url ?? '/', `http://${req.headers.host ?? 'localhost'}`);
    const pathname = url.pathname;

    // 1. Découverte & statut du serveur (GET /v1/join)
    if (req.method === 'GET' && pathname === '/v1/join') {
      const info = this.getStatusInfo();
      const payload: NethernetJoinMetadata = {
        dataVersion: 7,
        name: info.motd,
        protocol: info.protocol,
        version: info.version,
        level: info.levelName,
        players: info.playersOnline,
        maxPlayers: info.playersMax,
        gameType: 0,
        editor: false,
        hardcore: false,
        onlineAuth: true,
        selfSignedAuth: info.offline,
        nonce: this.nonce,
        transportLayer: 2,
        connection: 4
      };
      const body = JSON.stringify(payload);
      res.writeHead(200, {
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(body)
      });
      res.end(body);
      return;
    }

    // 2. Négociation SDP WebRTC (POST /v1/join/{clientNetworkId})
    if (req.method === 'POST' && pathname.startsWith('/v1/join/')) {
      const rawNetworkId = pathname.slice('/v1/join/'.length).trim();
      if (!rawNetworkId) {
        this.sendText(res, 400, 'Expected /v1/join/{networkID}');
        return;
      }

      const nethernetServer = this.getNethernetServer();
      if (!nethernetServer) {
        this.sendText(res, 503, 'Service unavailable');
        return;
      }

      const offerSdp = await this.readBody(req);
      if (!offerSdp.trim()) {
        this.sendText(res, 400, 'Missing SDP offer in request body');
        return;
      }

      this.lastClientHost = url.hostname;

      let clientNetworkId: bigint;
      try {
        clientNetworkId = BigInt(rawNetworkId);
      } catch {
        // Si l'identifiant est hexadécimal sans préfixe 0x
        try {
          clientNetworkId = BigInt(`0x${rawNetworkId}`);
        } catch {
          clientNetworkId = crypto.randomBytes(8).readBigUInt64BE() & 0x7fffffffffffffffn;
        }
      }

      const connectionId = crypto.randomBytes(8).readBigUInt64BE() & 0x7fffffffffffffffn;
      const incomingSignal = new SignalStructure(
        SignalType.ConnectRequest,
        connectionId,
        offerSdp,
        clientNetworkId
      );

      console.log(
        `[NetherNet HTTP] Offre WebRTC reçue du client local (networkId=${rawNetworkId}, ${offerSdp.length} octets)`
      );

      let responded = false;
      const timeout = setTimeout(() => {
        if (!responded) {
          responded = true;
          this.sendText(res, 504, 'WebRTC answer generation timed out');
        }
      }, 10000);

      try {
        await nethernetServer.handleOffer(incomingSignal, (outSignal) => {
          if (responded) return;

          if (outSignal.type === SignalType.ConnectResponse) {
            responded = true;
            clearTimeout(timeout);

            let answerSdp = outSignal.data;
            try {
              answerSdp = attachIdentity(answerSdp, {
                privateKey: this.identity.privateKey,
                token: this.identity.createToken(),
                domain: 'self'
              });
            } catch (err) {
              console.warn('[NetherNet HTTP] Impossible d’attacher a=identity à la réponse SDP:', err);
            }

            res.writeHead(200, {
              'Content-Type': 'application/sdp',
              'Content-Length': Buffer.byteLength(answerSdp)
            });
            res.end(answerSdp);
          } else if (outSignal.type === SignalType.ConnectError) {
            responded = true;
            clearTimeout(timeout);
            this.sendText(res, 500, `NetherNet ConnectError: ${outSignal.data}`);
          }
        });
      } catch (err) {
        if (!responded) {
          responded = true;
          clearTimeout(timeout);
          console.error('[NetherNet HTTP] Erreur dans handleOffer:', err);
          this.sendText(res, 500, 'Internal signaling error');
        }
      }
      return;
    }

    this.sendText(res, 404, 'Not found');
  }

  private readBody(req: http.IncomingMessage): Promise<string> {
    return new Promise((resolve, reject) => {
      const chunks: Buffer[] = [];
      req.on('data', (chunk: Buffer) => chunks.push(chunk));
      req.on('end', () => resolve(Buffer.concat(chunks).toString('utf-8')));
      req.on('error', reject);
    });
  }

  private sendText(res: http.ServerResponse, status: number, text: string): void {
    res.writeHead(status, {
      'Content-Type': 'text/plain; charset=utf-8',
      'Content-Length': Buffer.byteLength(text)
    });
    res.end(text);
  }
}
