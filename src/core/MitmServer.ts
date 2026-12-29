import dns from 'node:dns/promises';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import {
  Client,
  Relay,
  type AuthenticationResult,
  type Player,
  type Version
} from 'bedrock-protocol';
import prismarineAuth, {
  type Authflow as AuthflowType,
  type ServerDeviceCodeResponse
} from 'prismarine-auth';
import { CommandManager } from '../commands/CommandManager.js';
import { CropFarmModule } from '../modules/game/CropFarmModule.js';
import { createModules } from '../modules/createModules.js';
import { isCustomizable } from '../modules/ModuleOptions.js';
import { MiningModule } from '../modules/game/MiningModule.js';
import { ModuleManager } from '../modules/ModuleManager.js';
import { parseServer, type ModuleSettingsMap, type ServerAddress } from '../settings/Settings.js';
import { PlayerState } from '../state/PlayerState.js';
import { WorldTracker } from '../state/WorldTracker.js';
import { PacketLogger } from '../utils/PacketLogger.js';
import {
  attachUpstreamHttpSignaling,
  configureLocalNethernetServer,
  DownstreamNethernetHttpServer,
  ensureOfflineClientIdentity,
  probeRemoteNethernetHttp,
  type NethernetJoinMetadata,
  type NethernetRawClient,
  type NethernetRawServer
} from './NethernetHttpBridge.js';
import { describeLogin, reportRefusedLogin, sendOriginalClientData, type LoginDescription } from './loginData.js';
import { TakeoverManager } from './TakeoverManager.js';
import { TickLoop } from './TickLoop.js';

const require = createRequire(import.meta.url);
const { Authflow, Titles } = prismarineAuth;
const bpOptions = require('bedrock-protocol/src/options') as {
  CURRENT_VERSION: string;
  Versions: Record<string, number>;
};

export type TransportMode = 'auto' | 'nethernet-http' | 'nethernet-lan' | 'raknet';

/**
 * Configuration globale de Bedrock MITM.
 */
export interface MitmConfig {
  /** Adresse IP ou nom d'hôte du serveur Bedrock distant. */
  host: string;
  /** Port TCP/UDP du serveur Bedrock distant (défaut: 19132). */
  port: number;
  /** Version du protocole Bedrock (ex: "1.26.70"). Chaîne vide pour auto-détection. */
  version?: string;
  /** Désactive l'authentification Xbox Live si le serveur cible est en mode offline. */
  offline?: boolean;
  /** Interface locale d'écoute du serveur local (ex: "0.0.0.0" ou "127.0.0.1"). */
  listenHost: string;
  /** Port local d'écoute du serveur local (ex: 19132). */
  listenPort: number;
  /** Dossier de cache des jetons d'authentification Xbox Live / Microsoft. */
  profilesFolder?: string;
  /** Préfixe des commandes privées interceptées dans le chat local (ex: "."). */
  commandPrefix: string;
  /** Délai sans `player_auth_input` (en ms) avant bascule automatique en mode autonome (défaut: 200). */
  clientTimeoutMs?: number;
  /** Transport local (défaut: 'nethernet-http' compatible Bedrock 1.26+ onglet Serveurs + LAN UDP 7551 si libre). */
  downstreamTransport?: 'nethernet' | 'raknet';
  /** Transport vers le serveur distant (défaut: 'auto', détecte automatiquement HTTP /v1/join NetherNet vs RakNet). */
  upstreamTransport?: TransportMode;
  /** Réglages des modules (activation à la connexion, délai, rayon, cultures) choisis dans l'interface. */
  moduleSettings?: ModuleSettingsMap;
  /** Appelé avec le code Microsoft à valider, puis avec `null` une fois la connexion acceptée. */
  onAuthCode?: (code: AuthCode | null) => void;
}

/** Code de connexion Microsoft à saisir dans le navigateur. */
export interface AuthCode {
  url: string;
  code: string;
}

/**
 * Enveloppe de désérialisation émise par `RelayPlayer` dans `bedrock-protocol`.
 */
export interface PacketPayload {
  name: string;
  params: Record<string, any>;
}

export interface DeserializedPacket {
  data: PacketPayload;
  canceled?: boolean;
  /** Mettre à `true` depuis un module si `params` a été modifié et doit être re-sérialisé au lieu d'être relayé en brut. */
  modified?: boolean;
  fullBuffer?: Buffer;
}

/**
 * Extension typée de `Player` correspondant à l'instance `RelayPlayer` interne de `bedrock-protocol`.
 */
export interface RelayPlayer extends Player {
  /** Le client a reçu un `transfer` : il va quitter cette connexion pour en ouvrir une autre vers le serveur local. */
  transferring?: boolean;
  upstream?: Client;
  serializer: { createPacketBuffer(packet: PacketPayload): Buffer };
  skinData?: Record<string, unknown>;
  upOutLog?: (...args: unknown[]) => void;
  upInLog?: (...args: unknown[]) => void;
  flushUpQueue?: () => void;
  readUpstream?: (packet: Buffer) => void;
  on(
    event: 'login',
    cb: (result: { user: object; authentication: AuthenticationResult }) => void
  ): any;
  on(event: 'join', cb: () => void): any;
  on(event: 'close', cb: (reason: string) => void): any;
  on(event: 'packet', cb: (packet: object) => void): any;
  on(event: 'spawn', cb: (reason: string) => void): any;
  on(
    event: 'serverbound',
    listener: (data: PacketPayload, des: DeserializedPacket) => void
  ): any;
  on(
    event: 'clientbound',
    listener: (data: PacketPayload, des: DeserializedPacket) => void
  ): any;
}

/** `ClientStatus.Disconnected` de `bedrock-protocol`. */
const DISCONNECTED_STATUS = 0;

/** Transport d'un serveur distant et adresse à utiliser pour s'y connecter. */
interface ResolvedDestination {
  server: ServerAddress;
  mode: 'nethernet-http' | 'raknet';
  /** RakNet attend une adresse IP ; la signalisation HTTP garde le nom de domaine. */
  connectHost: string;
  meta: NethernetJoinMetadata | null;
}

/** Résout l'adresse d'un serveur puis détecte son transport (NetherNet HTTP `/v1/join` ou RakNet). */
async function resolveDestination(
  server: ServerAddress,
  transport: TransportMode = 'auto'
): Promise<ResolvedDestination> {
  let address: string;
  try {
    address = (await dns.lookup(server.host, { family: 4 })).address;
  } catch {
    throw new Error(
      `Adresse introuvable : "${server.host}". Vérifiez l'orthographe et votre connexion Internet.`
    );
  }
  const mayUseHttp = transport === 'auto' || transport === 'nethernet-http';
  const meta = mayUseHttp ? await probeRemoteNethernetHttp(server.host, server.port) : null;
  const mode = meta || transport === 'nethernet-http' ? 'nethernet-http' : 'raknet';
  return { server, mode, connectHost: mode === 'raknet' ? address : server.host, meta };
}

/**
 * Sous-classe de `Relay` supportant :
 * 1. La tolérance au conflit UDP 7551 lorsque Minecraft Bedrock est déjà ouvert sur le même PC Windows.
 * 2. La connexion amont vers les serveurs Bedrock 1.26+ utilisant NetherNet HTTP Signaling (`/v1/join`).
 * 3. Les transferts d'un serveur à l'autre (lobby -> serveur de jeu) sans quitter le serveur local.
 */
class MitmRelay extends Relay {
  public lanUdpBound: boolean = false;
  /** Délai laissé au client pour revenir après un transfert. Passé ce délai, il rejoint le serveur choisi au départ. */
  private static readonly TRANSFER_TIMEOUT_MS = 60_000;

  private readonly defaultDestination: ResolvedDestination;
  private readonly sharedAuthflow?: AuthflowType;
  /** Dernière connexion acceptée par un serveur, pour la comparer à une connexion refusée. */
  private lastAcceptedLogin: LoginDescription | null = null;
  private transfer: {
    destination: Promise<ResolvedDestination>;
    from: RelayPlayer;
    expiresAt: number;
  } | null = null;

  constructor(
    options: ConstructorParameters<typeof Relay>[0],
    defaultDestination: ResolvedDestination,
    sharedAuthflow?: AuthflowType
  ) {
    super(options);
    this.defaultDestination = defaultDestination;
    this.sharedAuthflow = sharedAuthflow;

    // `forceSingle` refuserait le client de retour tant que son ancienne connexion n'est pas fermée
    const anySelf = this as unknown as { onOpenConnection: (conn: unknown) => void };
    const openConnection = anySelf.onOpenConnection;
    anySelf.onOpenConnection = (conn) => {
      this.transfer?.from.close();
      openConnection(conn);
    };
  }

  /** Dirige la prochaine connexion du client vers `server`. */
  public prepareTransfer(from: RelayPlayer, server: ServerAddress): void {
    const destination = resolveDestination(server);
    destination.catch(() => undefined); // L'erreur est signalée au joueur dans `openUpstreamConnection`
    this.transfer = { destination, from, expiresAt: Date.now() + MitmRelay.TRANSFER_TIMEOUT_MS };
  }

  public hasPendingTransfer(): boolean {
    return this.transfer !== null && Date.now() < this.transfer.expiresAt;
  }

  private takeDestination(): Promise<ResolvedDestination> {
    const pending = this.hasPendingTransfer() ? this.transfer : null;
    this.transfer = null;
    return pending?.destination ?? Promise.resolve(this.defaultDestination);
  }

  public getNethernetServer(): NethernetRawServer | null {
    const anySelf = this as unknown as {
      transport?: { nethernet?: NethernetRawServer };
    };
    return anySelf.transport?.nethernet ?? null;
  }

  public override async listen(): Promise<void> {
    const anySelf = this as unknown as {
      _closed?: boolean;
      options: Record<string, any>;
      transportServer: new (opts: Record<string, any>, server: unknown) => {
        nethernet?: NethernetRawServer & { socket?: { close: () => void } | null };
        listen: () => Promise<void> | void;
        updateAdvertisement: () => void;
        onError?: (err: Error) => void;
        onOpenConnection?: (conn: unknown) => void;
        onCloseConnection?: (conn: unknown, reason?: string) => void;
        onEncapsulated?: (buffer: Buffer, address: unknown) => void;
        onClose?: (reason?: string) => void;
      };
      transport: any;
      onConnectionError: (err: Error) => void;
      onOpenConnection: (conn: unknown) => void;
      onCloseConnection: (conn: unknown, reason?: string) => void;
      onEncapsulated: (buffer: Buffer, address: unknown) => void;
      serverTimer?: NodeJS.Timeout;
      conLog: (...args: unknown[]) => void;
    };

    if (anySelf.options.transport !== 'nethernet') {
      await super.listen();
      return;
    }

    if (anySelf._closed) return;
    const { host, port, maxPlayers } = anySelf.options;
    anySelf.transport = new anySelf.transportServer(
      { host, port, ...anySelf.options.nethernet, maxPlayers },
      this
    );
    if (anySelf.transport.nethernet) {
      configureLocalNethernetServer(anySelf.transport.nethernet);
    }
    anySelf.transport.onError = (error: Error) => anySelf.onConnectionError(error);

    try {
      await Promise.resolve(anySelf.transport.listen());
      this.lanUdpBound = true;
    } catch (err) {
      const code = (err as NodeJS.ErrnoException)?.code;
      if (code === 'EADDRINUSE') {
        // Sur le même PC Windows, Minecraft.Windows.exe occupe déjà UDP 0.0.0.0:7551.
        // Le serveur NetherNet fonctionne sans socket UDP 7551 grâce au serveur HTTP TCP /v1/join sur listenPort !
        this.lanUdpBound = false;
        try {
          anySelf.transport.nethernet?.socket?.close?.();
        } catch {
          // ignore
        }
        if (anySelf.transport.nethernet) {
          anySelf.transport.nethernet.socket = null;
        }
      } else {
        throw err;
      }
    }

    if (anySelf._closed) return;

    anySelf.transport.onOpenConnection = anySelf.onOpenConnection;
    anySelf.transport.onCloseConnection = anySelf.onCloseConnection;
    anySelf.transport.onEncapsulated = anySelf.onEncapsulated;
    anySelf.transport.onClose = (reason?: string) => this.close(reason || 'Transport closed');

    anySelf.serverTimer = setInterval(() => {
      anySelf.transport.updateAdvertisement();
    }, 1000);
  }

  // Remplace `openUpstreamConnection` de `Relay` pour supporter NetherNet HTTP `/v1/join/{networkId}` en amont
  public async openUpstreamConnection(
    ds: RelayPlayer,
    clientAddr: { hash?: string } | bigint | string
  ): Promise<void> {
    const anySelf = this as unknown as {
      options: Record<string, any>;
      enableChunkCaching?: boolean;
      upstreams: Map<string, Client>;
      conLog: (...args: unknown[]) => void;
    };

    const addrKey =
      typeof clientAddr === 'object' && clientAddr !== null && 'hash' in clientAddr && clientAddr.hash
        ? clientAddr.hash
        : String(clientAddr);

    const isOffline = Boolean(anySelf.options.offline);
    const cacheAccountKey = isOffline
      ? ds.profile?.name || 'OfflinePlayer'
      : ds.profile?.xuid || ds.profile?.name || 'default';

    let destination: ResolvedDestination;
    try {
      destination = await this.takeDestination();
    } catch (err) {
      ds.disconnect(`Transfert impossible :\n${err instanceof Error ? err.message : String(err)}`);
      return;
    }
    // Le client a pu partir pendant la détection du transport
    if (ds.status === DISCONNECTED_STATUS) return;

    const { server, mode, connectHost } = destination;
    const useNethernetHttp = mode === 'nethernet-http';

    const clientOptions: Record<string, any> = {
      authTitle: anySelf.options.authTitle ?? Titles.MinecraftNintendoSwitch,
      flow: anySelf.options.flow ?? 'live',
      deviceType: anySelf.options.deviceType ?? 'Nintendo',
      authflow: isOffline ? undefined : this.sharedAuthflow,
      offline: isOffline,
      username: cacheAccountKey,
      version: anySelf.options.version,
      host: connectHost,
      port: server.port,
      transport: useNethernetHttp ? 'nethernet' : 'raknet',
      nethernet: useNethernetHttp ? { networkId: 1n, signalling: 'lan' } : undefined,
      batchingInterval: anySelf.options.batchingInterval,
      profilesFolder: anySelf.options.profilesFolder,
      autoInitPlayer: false,
      onMsaCode: (code: ServerDeviceCodeResponse) => {
        if (anySelf.options.onMsaCode) {
          anySelf.options.onMsaCode(code, ds);
        } else {
          ds.disconnect(
            `Première connexion Xbox Live :\n${code.message}`
          );
        }
      }
    };

    console.log(
      `[MitmServer] Connexion amont vers ${server.host}:${server.port} (transport: ${mode})...`
    );

    // Au-delà des 15 s laissées à la liaison NetherNet, pour que la vraie cause d'un échec soit signalée
    (clientOptions as Record<string, unknown>).connectTimeout = 25_000;
    const client = new Client(clientOptions as ConstructorParameters<typeof Client>[0]);
    const anyClient = client as unknown as {
      noLoginForward?: boolean;
      options: Record<string, any>;
      outLog?: (...args: unknown[]) => void;
      inLog?: (...args: unknown[]) => void;
      readPacket?: (packet: Buffer) => void;
      connect: () => void;
      connection?: { nethernet?: NethernetRawClient };
    };

    // Le serveur reçoit le nom de domaine saisi (`ServerAddress`), même si la connexion se fait par IP
    anyClient.options.host = server.host;

    if (!anyClient.noLoginForward && ds.skinData) {
      anyClient.options.skinData = ds.skinData;
      sendOriginalClientData(client, ds.skinData);
    }
    const login = describeLogin(server, destination.meta, ds.skinData ?? {});
    anyClient.outLog = ds.upOutLog;
    anyClient.inLog = ds.upInLog;

    if (useNethernetHttp && anyClient.connection?.nethernet) {
      const nethClient = anyClient.connection.nethernet;
      attachUpstreamHttpSignaling(nethClient, server.host, server.port, (err) => {
        client.emit('error', err);
      });

      if (isOffline) {
        client.once('session', () => {
          ensureOfflineClientIdentity(client as any, nethClient);
        });
      }
    }

    let joined = false;
    let closeMessage = 'Le serveur distant a fermé la connexion.';
    (client as NodeJS.EventEmitter).on('kick', (packet: { message?: string }) => {
      if (joined) return; // Une fois en jeu, le client reçoit directement le message du serveur
      const reason = String(packet.message ?? '');
      closeMessage = `Connexion refusée par ${server.host}:${server.port} :\n${reason}`;
      reportRefusedLogin(login, reason, this.lastAcceptedLogin);
    });

    client.once('join', () => {
      joined = true;
      this.lastAcceptedLogin = login;
      console.log('[MitmServer] Connecté et authentifié auprès du serveur distant !');
      client.write('client_cache_status', { enabled: Boolean(anySelf.enableChunkCaching) });
      ds.upstream = client;
      ds.flushUpQueue?.();
      anyClient.readPacket = (packet: Buffer) => ds.readUpstream?.(packet);
      this.emit('join', ds, client);
    });

    const forgetUpstream = (): void => {
      if (anySelf.upstreams.get(addrKey) === client) anySelf.upstreams.delete(addrKey);
    };

    client.on('error', (err: Error) => {
      console.error('[MitmServer] Erreur serveur distant:', err.message);
      if (!ds.transferring) ds.disconnect(`Erreur connexion serveur distant :\n${err.message}`);
      forgetUpstream();
    });

    client.on('close', (reason: string) => {
      console.log(`[MitmServer] Serveur distant fermé (${reason || 'fin de session'}).`);
      if (!ds.transferring) ds.disconnect(closeMessage);
      forgetUpstream();
    });

    // Quitte aussi le serveur distant quand le client local s'en va
    ds.on('close', () => client.close());

    anySelf.upstreams.set(addrKey, client);
    anyClient.connect();
  }
}

/**
 * Serveur local Man-in-the-Middle orchestrant `MitmRelay`, NetherNet HTTP (`/v1/join`),
 * l'état du joueur, la boucle 20 TPS, la bascule Alt-Tab, les commandes locales et les modules.
 */
export class MitmServer {
  public readonly config: MitmConfig;
  public readonly state: PlayerState;
  public readonly world: WorldTracker;
  public readonly logger: PacketLogger;
  public readonly tickLoop: TickLoop;
  public readonly takeover: TakeoverManager;
  public readonly modules: ModuleManager;
  public readonly commands: CommandManager;

  private relay: MitmRelay | null = null;
  private httpSignalingServer: DownstreamNethernetHttpServer | null = null;
  private activePlayer: RelayPlayer | null = null;
  private moduleSettings: ModuleSettingsMap = {};
  private autoStartDone: boolean = false;
  /** Serveur où se trouve le joueur, différent de `config` après un transfert. */
  private currentServer: ServerAddress | null = null;
  /** Modules actifs avant un transfert, à réactiver sur le serveur suivant. */
  private modulesToResume: Set<string> | null = null;

  constructor(config: MitmConfig) {
    this.config = config;
    this.state = new PlayerState();
    this.world = new WorldTracker();
    this.logger = new PacketLogger();
    this.tickLoop = new TickLoop(20);

    this.takeover = new TakeoverManager(
      this.state,
      () => this.activePlayer,
      config.clientTimeoutMs ?? 200
    );

    this.modules = new ModuleManager(this);
    this.commands = new CommandManager(this, config.commandPrefix || '.');

    // Enregistrement des modules embarqués
    for (const module of createModules(config.host)) {
      this.modules.register(module);
    }
    this.applyModuleSettings(config.moduleSettings ?? {});

    // Liaison de la boucle 20 TPS au gestionnaire autonome et aux modules actifs
    this.tickLoop.onTick(() => {
      this.takeover.processTick((tick, playerState) => {
        this.modules.dispatchTick(tick, playerState);
      });
    });
  }

  /**
   * Retourne le client local actuellement connecté au serveur local (ou `null`).
   */
  public getActivePlayer(): RelayPlayer | null {
    return this.activePlayer;
  }

  /**
   * Applique les réglages des modules, y compris en cours de partie : un module dont l'activation
   * à la connexion vient d'être changée est alors immédiatement activé ou désactivé.
   */
  public applyModuleSettings(settings: ModuleSettingsMap): void {
    const previous = this.moduleSettings;
    this.moduleSettings = settings;

    for (const module of this.modules.getAll()) {
      const next = settings[module.name];
      if (!next) continue;

      if (module instanceof CropFarmModule && next.farm) {
        module.configure(next.farm);
      }
      if (isCustomizable(module) && next.options) {
        module.configureCustomOptions(next.options);
      }
      if (module instanceof MiningModule && next.mining) {
        module.configure(next.mining);
      }
      if (next.autoStart === previous[module.name]?.autoStart) continue;
      if (this.autoStartDone) {
        if (next.autoStart) this.modules.enable(module.name);
        else this.modules.disable(module.name);
      } else if (next.autoStart) {
        this.modulesToResume?.add(module.name);
      } else {
        this.modulesToResume?.delete(module.name);
      }
    }
  }

  /** Serveur où se trouve le joueur, ou `null` si aucun client n'est connecté. */
  public getCurrentServer(): ServerAddress | null {
    return this.currentServer;
  }

  /**
   * Garde le client sur le serveur local quand un serveur l'envoie vers un autre (lobby -> serveur de jeu) :
   * le client est redirigé vers le serveur local, qui se connecte lui-même au serveur demandé.
   */
  private redirectTransfer(player: RelayPlayer, params: Record<string, any>, des: DeserializedPacket): void {
    if (!this.relay) return;

    let target: ServerAddress;
    try {
      target = parseServer({ host: params.server_address, port: params.port || 19132 });
    } catch {
      console.warn(
        `[Transfert] Adresse non prise en charge : "${params.server_address}". Le client quitte le serveur local.`
      );
      return;
    }

    const localAddress = this.httpSignalingServer?.getLastClientHost() ?? '127.0.0.1';
    console.log(`[Transfert] ${target.host}:${target.port}, via le serveur local (${localAddress}).`);

    const activeModules = this.modules.getActive().map((module) => module.name);
    this.modules.disableAll();
    this.modulesToResume = new Set(activeModules);
    this.currentServer = target;
    this.takeover.reset();
    this.state.reset();
    this.autoStartDone = false;
    if (this.activePlayer === player) this.activePlayer = null;

    params.server_address = localAddress;
    params.port = this.config.listenPort;
    des.modified = true;

    player.transferring = true;
    this.relay.prepareTransfer(player, target);
    // Le client ferme normalement lui-même l'ancienne connexion
    setTimeout(() => player.close(), 1500);
  }

  /** Active, une seule fois par connexion, les modules cochés dans l'interface (ou ceux actifs avant un transfert). */
  private autoStartModules(): void {
    if (this.autoStartDone) return;
    this.autoStartDone = true;
    const names =
      this.modulesToResume ??
      Object.keys(this.moduleSettings).filter((name) => this.moduleSettings[name]?.autoStart);
    this.modulesToResume = null;
    for (const name of names) this.modules.enable(name);
  }

  /**
   * Détecte le transport du serveur distant, démarre `MitmRelay`, le serveur HTTP `/v1/join` et la boucle 20 TPS.
   */
  public async start(): Promise<void> {
    const profilesDir = path.resolve(this.config.profilesFolder || './profiles');
    fs.mkdirSync(profilesDir, { recursive: true });

    // 1. Résolution de l'adresse et auto-détection du transport (NetherNet HTTP /v1/join vs RakNet)
    const destination = await resolveDestination(
      { host: this.config.host, port: this.config.port, version: '' },
      this.config.upstreamTransport
    );
    const { meta: remoteMeta, mode: upstreamMode } = destination;

    const resolvedVersionStr =
      this.config.version && this.config.version.trim() !== ''
        ? this.config.version.trim()
        : remoteMeta?.version && bpOptions.Versions[remoteMeta.version]
          ? remoteMeta.version
          : bpOptions.CURRENT_VERSION;

    const protocolNumber =
      bpOptions.Versions[resolvedVersionStr] ?? remoteMeta?.protocol ?? 2259;

    this.state.configureForVersion(resolvedVersionStr);
    this.world.configureForVersion(resolvedVersionStr);

    // 2. Pré-authentification Xbox Live dès le démarrage du serveur local (évite tout timeout WebRTC en jeu)
    let sharedAuthflow: AuthflowType | undefined;
    if (!this.config.offline) {
      console.log('[Xbox Live Auth] Vérification du cache d’authentification dans ./profiles...');
      sharedAuthflow = new Authflow(
        'xbox-account',
        profilesDir,
        {
          authTitle: Titles.MinecraftNintendoSwitch,
          deviceType: 'Nintendo',
          flow: 'live'
        },
        (data: ServerDeviceCodeResponse) => {
          this.config.onAuthCode?.({ url: data.verification_uri, code: data.user_code });
          console.log('\n============================================================');
          console.log(' [Xbox Live Auth] Connexion Microsoft requise !');
          console.log(` 1. Ouvrez dans votre navigateur : ${data.verification_uri}`);
          console.log(` 2. Entrez le code               : ${data.user_code}`);
          console.log(' (En attente de votre validation... Mise en cache dans ./profiles)');
          console.log('============================================================\n');
        }
      );

      await (
        sharedAuthflow as unknown as {
          getMinecraftBedrockServicesToken: (opts: { version: string }) => Promise<unknown>;
        }
      ).getMinecraftBedrockServicesToken({ version: resolvedVersionStr });
      this.config.onAuthCode?.(null);
      console.log('[Xbox Live Auth] Compte Xbox Live prêt et mis en cache !');
    }

    const downstreamTransport = this.config.downstreamTransport ?? 'nethernet';
    const motdTitle = '§bBedrock MITM';
    const motdSub = remoteMeta?.name
      ? `-> ${remoteMeta.name.slice(0, 40)}`
      : `-> ${this.config.host}:${this.config.port}`;

    const relayOptions = {
      host: this.config.listenHost,
      port: this.config.listenPort,
      version: resolvedVersionStr as Version,
      offline: Boolean(this.config.offline),
      transport: downstreamTransport,
      profilesFolder: profilesDir,
      authTitle: Titles.MinecraftNintendoSwitch,
      deviceType: 'Nintendo',
      flow: 'live',
      forceSingle: true,
      omitParseErrors: true,
      motd: {
        motd: motdTitle,
        levelName: motdSub
      },
      destination: {
        host: this.config.host,
        port: this.config.port,
        offline: Boolean(this.config.offline)
      },
      onMsaCode: (data: ServerDeviceCodeResponse, ds?: RelayPlayer | Client) => {
        console.log('\n============================================================');
        console.log('[Xbox Live Auth] Première connexion détectée !');
        console.log(`1. Ouvrez : ${data.verification_uri}`);
        console.log(`2. Entrez le code : ${data.user_code}`);
        console.log('(Les jetons seront mis en cache automatiquement dans ./profiles)');
        console.log('============================================================\n');

        if (ds && 'sendDisconnectStatus' in ds) {
          ds.disconnect(
            `§b[Bedrock MITM - Première connexion Xbox Live]\n\n` +
              `§fOuvrez §e${data.verification_uri} §fet entrez le code :\n` +
              `§a§l${data.user_code}\n\n` +
              `§7Une fois validé dans votre navigateur, cliquez à nouveau sur Rejoindre !`
          );
        }
      }
    };

    this.relay = new MitmRelay(
      relayOptions as ConstructorParameters<typeof Relay>[0],
      destination,
      sharedAuthflow
    );

    // Absent des types de `Relay`, mais un `error` sans écouteur arrêterait tout le programme
    (this.relay as NodeJS.EventEmitter).on('error', (err: Error) => {
      console.error('[MitmServer] Erreur du serveur local:', err.message);
    });

    this.relay.on('connect', (player: Player) => {
      this.handleClientConnect(player as RelayPlayer);
    });

    await this.relay.listen();

    // 2. Si le transport aval est NetherNet (Bedrock 1.26+), on expose aussi l'endpoint HTTP /v1/join sur TCP listenPort
    if (downstreamTransport === 'nethernet') {
      this.httpSignalingServer = new DownstreamNethernetHttpServer({
        host: this.config.listenHost,
        port: this.config.listenPort,
        profilesDir,
        getNethernetServer: () => this.relay?.getNethernetServer() ?? null,
        getStatusInfo: () => ({
          motd: motdTitle,
          levelName: motdSub,
          version: resolvedVersionStr,
          protocol: protocolNumber,
          playersOnline: this.activePlayer ? 1 : 0,
          playersMax: 3,
          offline: Boolean(this.config.offline)
        })
      });
      await this.httpSignalingServer.listen();
    }

    this.tickLoop.start();

    console.log('============================================================');
    console.log(' Bedrock MITM démarré avec succès');
    console.log(
      ` Écoute locale    : ${this.config.listenHost}:${this.config.listenPort} (${
        downstreamTransport === 'nethernet' ? 'NetherNet HTTP /v1/join TCP + WebRTC UDP' : 'RakNet UDP'
      })`
    );
    if (downstreamTransport === 'nethernet') {
      console.log(
        ` Découverte LAN   : ${
          this.relay.lanUdpBound
            ? 'Active sur UDP 7551 (visible sur les autres appareils du LAN)'
            : 'UDP 7551 déjà occupé par Minecraft sur ce PC -> rejoignez via Onglet Serveurs (127.0.0.1:' +
              this.config.listenPort +
              ')'
        }`
      );
    }
    console.log(
      ` Serveur distant  : ${this.config.host}:${this.config.port} (${upstreamMode}${
        remoteMeta ? ` - "${remoteMeta.name}"` : ''
      })`
    );
    console.log(` Version Bedrock  : ${resolvedVersionStr} (protocole ${protocolNumber})`);
    console.log(
      ` Mode Auth        : ${this.config.offline ? 'Offline' : 'Xbox Live (cache ./profiles)'}`
    );
    console.log(
      ` Préfixe commande : "${this.config.commandPrefix}" (tapez ${this.config.commandPrefix}help en jeu)`
    );
    console.log('============================================================');
  }

  /**
   * Ferme proprement la boucle de ticks, les modules actifs, le logger, le serveur HTTP `/v1/join` et `MitmRelay`.
   */
  public async stop(): Promise<void> {
    this.tickLoop.stop();
    this.modules.disableAll();
    this.takeover.reset();
    this.state.reset();
    this.logger.close();

    if (this.httpSignalingServer) {
      await this.httpSignalingServer.close();
      this.httpSignalingServer = null;
    }

    if (this.relay) {
      await this.relay.close('Arrêt du serveur local.');
      this.relay = null;
    }
    this.activePlayer = null;
    this.currentServer = null;
  }

  /**
   * Remplace le relayage re-sérialisé de `RelayPlayer` par un passthrough binaire brut (`sendBuffer`) :
   * - Tous les paquets non annulés et non modifiés (`!des.modified`) sont transmis octet par octet tels quels,
   *   ce qui garantit une compatibilité totale avec les items/blocs moddés (NBT, `item_stack_request`, `inventory_transaction`).
   * - Synchronise `updateItemPalette` (`ShieldItemID`) sur le client ET sur `upstream` dès réception de `item_registry`.
   * - En cas d'erreur de parsing Protodef sur un paquet custom, le paquet brut est quand même relayé sans déconnecter le joueur.
   */
  private installRawPassthrough(player: RelayPlayer): void {
    const anyPlayer = player as unknown as {
      server: {
        deserializer: { parsePacketBuffer: (buf: Buffer) => DeserializedPacket };
      };
      startRelaying: boolean;
      sentStartGame: boolean;
      downQ: Buffer[];
      upQ: Buffer[];
      chunkSendCache: Array<{ raw: Buffer; params: Record<string, any>; modified: boolean }>;
      enableChunkCaching?: boolean;
      status: number;
      upstream?: Client & { updateItemPalette?: (palette: unknown[]) => void };
      updateItemPalette?: (palette: unknown[]) => void;
      readUpstream: (packet: Buffer) => void;
      readPacket: (packet: Buffer) => void;
      flushDownQueue: () => void;
      flushUpQueue: () => void;
    };

    const protoReadPacket = Object.getPrototypeOf(Object.getPrototypeOf(player)).readPacket as (
      packet: Buffer
    ) => void;

    const syncItemPalette = (name: string, params: Record<string, any>): void => {
      if (name === 'item_registry' && Array.isArray(params.itemstates)) {
        anyPlayer.updateItemPalette?.(params.itemstates);
        anyPlayer.upstream?.updateItemPalette?.(params.itemstates);
      } else if (name === 'start_game' && Array.isArray(params.itemstates)) {
        anyPlayer.updateItemPalette?.(params.itemstates);
        anyPlayer.upstream?.updateItemPalette?.(params.itemstates);
      }
    };

    anyPlayer.flushDownQueue = () => {
      for (const packet of anyPlayer.downQ) {
        try {
          const des = anyPlayer.server.deserializer.parsePacketBuffer(packet);
          if (des.data.name === 'play_status' && des.data.params.status === 'login_success') {
            continue;
          }
          syncItemPalette(des.data.name, des.data.params);
        } catch {
          // Relaye quand même en brut si paquet custom
        }
        player.sendBuffer(packet, true);
      }
      anyPlayer.downQ = [];
    };

    anyPlayer.flushUpQueue = () => {
      if (!anyPlayer.upstream) return;
      for (const packet of anyPlayer.upQ) {
        try {
          const des = anyPlayer.server.deserializer.parsePacketBuffer(packet);
          if (des.data.name === 'client_cache_status') {
            anyPlayer.upstream.queue('client_cache_status', {
              enabled: Boolean(anyPlayer.enableChunkCaching)
            });
            continue;
          }
        } catch {
          // Relaye en brut
        }
        anyPlayer.upstream.sendBuffer(packet, true);
      }
      anyPlayer.upQ = [];
    };

    // Flux Serveur -> MITM -> Client
    anyPlayer.readUpstream = (packet: Buffer) => {
      // L'ancien serveur ne doit plus rien envoyer (ex: écran de déconnexion) à un client en cours de transfert
      if (player.transferring) return;

      if (!anyPlayer.startRelaying) {
        anyPlayer.downQ.push(packet);
        return;
      }

      let des: DeserializedPacket;
      try {
        des = anyPlayer.server.deserializer.parsePacketBuffer(packet);
      } catch (err) {
        // Ne jamais déconnecter sur un paquet serveur custom/moddé : on relaye les octets bruts tels quels
        if (this.logger.isEnabled()) {
          console.warn(
            `[MitmServer] Paquet clientbound non parsé (${packet.byteLength}B), relayé en brut:`,
            err instanceof Error ? err.message : err
          );
        }
        player.sendBuffer(packet);
        return;
      }

      const { name, params } = des.data;
      if (name === 'play_status' && params.status === 'login_success') {
        return;
      }

      syncItemPalette(name, params);

      player.emit('clientbound', des.data, des);

      if (!des.canceled) {
        if (name === 'start_game') {
          setTimeout(() => {
            anyPlayer.sentStartGame = true;
          }, 500);
        } else if (name === 'level_chunk' && !anyPlayer.sentStartGame) {
          anyPlayer.chunkSendCache.push({
            raw: packet,
            params,
            modified: Boolean(des.modified)
          });
          return;
        }

        if (des.modified) {
          player.queue(name, params);
        } else {
          player.sendBuffer(packet);
        }
      }

      if (anyPlayer.chunkSendCache.length > 0 && anyPlayer.sentStartGame) {
        for (const entry of anyPlayer.chunkSendCache) {
          if (entry.modified) {
            player.queue('level_chunk', entry.params);
          } else {
            player.sendBuffer(entry.raw);
          }
        }
        anyPlayer.chunkSendCache = [];
      }
    };

    // Flux Client -> MITM -> Serveur
    anyPlayer.readPacket = (packet: Buffer) => {
      if (!anyPlayer.startRelaying) {
        protoReadPacket.call(player, packet);
        return;
      }

      if (!anyPlayer.upstream) {
        anyPlayer.upQ.push(packet);
        return;
      }

      anyPlayer.flushUpQueue();

      let des: DeserializedPacket;
      try {
        des = anyPlayer.server.deserializer.parsePacketBuffer(packet);
      } catch (err) {
        // Ne jamais planter ni corrompre une interaction sur item moddé : passthrough brut direct !
        if (this.logger.isEnabled()) {
          console.warn(
            `[MitmServer] Paquet serverbound non parsé (${packet.byteLength}B), relayé en brut:`,
            err instanceof Error ? err.message : err
          );
        }
        anyPlayer.upstream.sendBuffer(packet);
        return;
      }

      player.emit('serverbound', des.data, des);
      if (des.canceled) return;

      const { name, params } = des.data;
      if (name === 'client_cache_status') {
        anyPlayer.upstream.queue('client_cache_status', {
          enabled: Boolean(anyPlayer.enableChunkCaching)
        });
        return;
      }

      if (name === 'set_local_player_as_initialized') {
        anyPlayer.status = 3;
      }

      if (des.modified) {
        anyPlayer.upstream.queue(name, params);
      } else {
        anyPlayer.upstream.sendBuffer(packet);
      }
    };
  }

  private handleClientConnect(player: RelayPlayer): void {
    console.log('[MitmServer] Connexion WebRTC/Réseau entrante du client Minecraft local...');

    this.installRawPassthrough(player);

    if (!this.relay?.hasPendingTransfer()) {
      this.modulesToResume = null;
      this.currentServer = { host: this.config.host, port: this.config.port, version: '' };
    }

    this.activePlayer = player;
    this.state.reset();
    this.world.reset();
    this.takeover.reset();
    this.autoStartDone = false;

    player.on('join', () => {
      const playerName = player.profile?.name ?? 'Joueur';
      if (player.version && bpOptions.Versions[String(player.version)]) {
        this.state.configureForVersion(String(player.version));
      }
      console.log(
        `[MitmServer] Client local authentifié : ${playerName} (protocole/version ${player.version ?? 'inconnue'})`
      );
    });

    // Flux Client -> MITM -> Serveur
    player.on('serverbound', ({ name, params }, des) => {
      try {
        // 1. Interception des commandes privées dans le chat (ex: .help, .status, .afk)
        if (this.commands.handleServerbound(player, name, params, des)) {
          this.logger.log('serverbound', name, params, Boolean(des.canceled));
          return;
        }

        // 2. Filtrage Alt-Tab / mode autonome sur les inputs de mouvement du client
        if (name === 'player_auth_input') {
          this.takeover.handleClientAuthInput(des);
        }

        // 3. Mise à jour de l'état du joueur uniquement si le paquet client est retenu
        if (!des.canceled) {
          this.state.onServerbound(name, params);
        }

        // 4. Dispatch aux modules actifs
        this.modules.dispatchServerbound(name, params, des);

        // 5. Journalisation éventuelle
        this.logger.log('serverbound', name, params, Boolean(des.canceled));
      } catch (err) {
        console.error(`[MitmServer] Erreur dans le handler serverbound (${name}):`, err);
      }
    });

    // Flux Serveur -> MITM -> Client
    player.on('clientbound', ({ name, params }, des) => {
      try {
        if (name === 'transfer') {
          this.logger.log('clientbound', name, params, false);
          this.redirectTransfer(player, params, des);
          return;
        }

        // 1. Synchronisation de l'état du joueur et du cache de blocs depuis le serveur
        this.state.onClientbound(name, params);
        this.world.onClientbound(name, params);

        // 2. Message d'accueil local une fois le joueur apparu dans le monde
        if (name === 'play_status' && params.status === 'player_spawn') {
          CommandManager.sendLocalMessage(
            player,
            `§8[§bMITM§8] §7Bedrock MITM actif. Tapez §b${this.config.commandPrefix}help §7pour voir les commandes locales.`
          );
          this.autoStartModules();
        }

        // 3. Dispatch aux modules actifs
        this.modules.dispatchClientbound(name, params, des);

        // 4. Journalisation éventuelle
        this.logger.log('clientbound', name, params, Boolean(des.canceled));
      } catch (err) {
        console.error(`[MitmServer] Erreur dans le handler clientbound (${name}):`, err);
      }
    });

    player.on('close', (reason) => {
      const playerName = player.profile?.name ?? 'Client local';
      console.log(`[MitmServer] ${playerName} déconnecté (${reason || 'connexion fermée'}).`);

      if (this.activePlayer === player) {
        this.modules.disableAll();
        this.autoStartDone = false;
        this.takeover.reset();
        this.state.reset();
        this.activePlayer = null;
        this.currentServer = null;
      }
    });
  }
}
