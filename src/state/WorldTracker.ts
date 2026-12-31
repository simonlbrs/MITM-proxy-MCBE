import minecraftData from 'minecraft-data';
import type { Vec3 } from 'vec3';

/** Cultures suivies par les modules de farm : état de croissance Bedrock et valeur à maturité. */
const CROPS = {
  potatoes: { stateKey: 'growth', matureValue: 7 },
  carrots: { stateKey: 'growth', matureValue: 7 },
  beetroot: { stateKey: 'growth', matureValue: 7 },
  wheat: { stateKey: 'growth', matureValue: 7 },
  nether_wart: { stateKey: 'age', matureValue: 3 }
} as const;

/** Nom de bloc Bedrock (sans `minecraft:`) d'une culture prise en charge. */
export type CropName = keyof typeof CROPS;

/** Minerais du jeu de base, avec leurs variantes (ardoise des abîmes, redstone allumée...). */
const ORES = {
  coal: ['coal_ore', 'deepslate_coal_ore'],
  iron: ['iron_ore', 'deepslate_iron_ore'],
  copper: ['copper_ore', 'deepslate_copper_ore'],
  gold: ['gold_ore', 'deepslate_gold_ore', 'nether_gold_ore'],
  redstone: ['redstone_ore', 'lit_redstone_ore', 'deepslate_redstone_ore', 'lit_deepslate_redstone_ore'],
  lapis: ['lapis_ore', 'deepslate_lapis_ore'],
  diamond: ['diamond_ore', 'deepslate_diamond_ore'],
  emerald: ['emerald_ore', 'deepslate_emerald_ore'],
  quartz: ['quartz_ore'],
  debris: ['ancient_debris']
} as const;

export type OreName = keyof typeof ORES;
/** Ce qu'un module de minage peut casser : un minerai, tous les blocs absents du jeu de base, ou un bloc précis. */
export type MiningTarget = OreName | 'custom' | BlockName;
/**
 * Nom complet d'un bloc précis, par exemple `minecraft:emerald_ore`. Pour un bloc du jeu de base, un état peut
 * être exigé : `minecraft:cocoa[age=2]` ne désigne que le cacao mûr.
 */
export type BlockName = `${string}:${string}`;

export const MINING_LABELS: Record<OreName | 'custom', string> = {
  coal: 'Charbon',
  iron: 'Fer',
  copper: 'Cuivre',
  gold: 'Or',
  redstone: 'Redstone',
  lapis: 'Lapis',
  diamond: 'Diamant',
  emerald: 'Émeraude',
  quartz: 'Quartz',
  debris: 'Débris antiques',
  custom: 'Blocs ajoutés par le serveur'
};

/** Noms affichés des cultures. */
export const CROP_LABELS: Record<CropName, string> = {
  potatoes: 'Patates',
  carrots: 'Carottes',
  beetroot: 'Betteraves',
  wheat: 'Blé',
  nether_wart: 'Netherwart'
};

export interface CropRuntimeIds {
  /** Tous les stades de croissance. */
  all: ReadonlySet<number>;
  /** Plants mûrs uniquement. */
  mature: ReadonlySet<number>;
}

const NO_CROP_IDS: CropRuntimeIds = { all: new Set(), mature: new Set() };

/**
 * Index vertical du premier subchunk d'une dimension : -4 pour l'Overworld (y = -64), 0 pour le Nether et l'End.
 * Selon le paquet, la dimension est un nombre (`level_chunk`) ou un nom (`start_game` -> `'overworld'`).
 */
function getMinSubChunkY(dimension: unknown): number {
  switch (dimension) {
    case 1:
    case 2:
    case 'nether':
    case 'end':
      return 0;
    default:
      return -4;
  }
}

const FACE_OFFSETS = [
  [0, -1, 0],
  [0, 1, 0],
  [0, 0, -1],
  [0, 0, 1],
  [-1, 0, 0],
  [1, 0, 0]
] as const;

/** Sélection de blocs par `block_runtime_id` : un `Set` ou un test calculé. */
export interface BlockFilter {
  has(runtimeId: number): boolean;
}

export interface FoundBlock {
  x: number;
  y: number;
  z: number;
  runtimeId: number;
  distSq: number;
}

export interface RaycastHit {
  x: number;
  y: number;
  z: number;
  runtimeId: number;
  name: string;
  distance: number;
}

/**
 * Calcule le hash FNV1a-32 non signé d'un buffer (utilisé par Bedrock lorsque `block_network_ids_are_hashes = true`).
 */
function fnv1a32(buf: Buffer): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < buf.length; i++) {
    hash ^= buf[i]!;
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash >>> 0;
}

/**
 * Construit le compound NBT Little-Endian canonique d'un état de bloc Bedrock `{ name, states }` (SANS `version`)
 * pour calculer son hash FNV1a-32 officiel lorsque `block_network_ids_are_hashes = true`.
 *
 * Exemple vérifié sur 1.26.70 : `minecraft:potatoes [growth=7]` -> `1452406663`.
 */
function encodeCanonicalBlockStateNbt(
  name: string,
  states?: Record<string, { type?: string; value?: unknown }>
): Buffer {
  const parts: Buffer[] = [];
  const pushStr = (s: string) => {
    const b = Buffer.from(s, 'utf8');
    const len = Buffer.alloc(2);
    len.writeUInt16LE(b.length, 0);
    parts.push(len, b);
  };
  const pushI32 = (v: number) => {
    const b = Buffer.alloc(4);
    b.writeInt32LE(v, 0);
    parts.push(b);
  };

  // Root TAG_Compound ("")
  parts.push(Buffer.from([10]));
  pushStr('');

  // TAG_String "name"
  parts.push(Buffer.from([8]));
  pushStr('name');
  pushStr(name.includes(':') ? name : `minecraft:${name}`);

  // TAG_Compound "states" (clés triées alphabétiquement selon la norme Bedrock)
  parts.push(Buffer.from([10]));
  pushStr('states');
  if (states) {
    const keys = Object.keys(states).sort();
    for (const key of keys) {
      const entry = states[key];
      if (!entry) continue;
      const val = entry.value;
      const t = entry.type;
      if (t === 'byte' || typeof val === 'boolean') {
        parts.push(Buffer.from([1]));
        pushStr(key);
        parts.push(Buffer.from([val ? 1 : 0]));
      } else if (t === 'string' || typeof val === 'string') {
        parts.push(Buffer.from([8]));
        pushStr(key);
        pushStr(String(val ?? ''));
      } else {
        parts.push(Buffer.from([3]));
        pushStr(key);
        pushI32(Number(val ?? 0));
      }
    }
  }
  parts.push(Buffer.from([0])); // TAG_End states

  parts.push(Buffer.from([0])); // TAG_End root
  return Buffer.concat(parts);
}

/**
 * Lecteur binaire minimaliste pour décoder les SubChunks Bedrock (v8 / v9) sans dépendance lourde.
 */
class BinaryReader {
  public offset: number = 0;
  constructor(private readonly buf: Buffer) {}

  public remaining(): number {
    return this.buf.length - this.offset;
  }

  public readU8(): number {
    if (this.offset >= this.buf.length) throw new RangeError('EOF u8');
    return this.buf[this.offset++]!;
  }

  public readI8(): number {
    if (this.offset >= this.buf.length) throw new RangeError('EOF i8');
    const v = this.buf.readInt8(this.offset);
    this.offset += 1;
    return v;
  }

  public readU32LE(): number {
    if (this.offset + 4 > this.buf.length) throw new RangeError('EOF u32');
    const v = this.buf.readUInt32LE(this.offset);
    this.offset += 4;
    return v;
  }

  public readI32LE(): number {
    if (this.offset + 4 > this.buf.length) throw new RangeError('EOF i32');
    const v = this.buf.readInt32LE(this.offset);
    this.offset += 4;
    return v;
  }

  public readVarInt(): number {
    let result = 0;
    let shift = 0;
    while (shift < 35) {
      const byte = this.readU8();
      result |= (byte & 0x7f) << shift;
      if ((byte & 0x80) === 0) return result >>> 0;
      shift += 7;
    }
    throw new RangeError('VarInt trop long');
  }

  public readZigZag32(): number {
    const n = this.readVarInt();
    return (n >>> 1) ^ -(n & 1);
  }
}

/**
 * Cache léger des blocs du monde Bedrock autour du joueur.
 * Décode `level_chunk`, `subchunk`, `update_block` et `update_subchunk_blocks`.
 */
export class WorldTracker {
  /** SubChunks 16x16x16 indexés par `"cx,cy,cz"`, stockage XZY : `(lx << 8) | (lz << 4) | ly`. */
  private readonly subChunks: Map<string, Int32Array> = new Map();

  private blockNetworkIdsAreHashes: boolean = false;
  private protocolVersion: string = '1.26.70';

  /** `block_runtime_id` de chaque culture suivie, pour la palette active. */
  private readonly cropRuntimeIds: Map<string, { all: Set<number>; mature: Set<number> }> = new Map();

  private readonly oreRuntimeIds: Map<string, Set<number>> = new Map();
  /** `runtimeId` de tous les états d'un bloc, par `BlockName` (jeu de base et blocs du serveur). */
  private readonly idsByName: Map<string, Set<number>> = new Map();

  /** Blocs ajoutés par le serveur (`start_game.block_properties`) dont le nom a pu être retrouvé. */
  private readonly customBlockLabels: Map<number, string> = new Map();
  private serverHasCustomBlocks: boolean = false;

  /** Table `runtimeId -> nom + états` issue de `minecraft-data` (pour affichage lisible dans `lookblock`). */
  private readonly vanillaBlockLabels: Map<number, string> = new Map();

  /** IDs reconnus comme air (vanilla + auto-détection au niveau des yeux). */
  private readonly airRuntimeIds: Set<number> = new Set([0]);
  private readonly waterRuntimeIds: Set<number> = new Set();

  constructor() {
    this.rebuildBlockIds('1.26.70', false);
  }

  public reset(): void {
    this.subChunks.clear();
  }

  public getSubChunkCount(): number {
    return this.subChunks.size;
  }

  /** `block_runtime_id` d'une culture (tous stades et plants mûrs). */
  public getCropRuntimeIds(crop: CropName): CropRuntimeIds {
    return this.cropRuntimeIds.get(crop) ?? NO_CROP_IDS;
  }

  public isBlockNetworkIdsHashed(): boolean {
    return this.blockNetworkIdsAreHashes;
  }

  /**
   * Retourne le nom vanilla connu pour un `block_runtime_id` (ou `custom/inconnu` si la palette est moddée).
   */
  public getBlockLabel(runtimeId: number): string {
    return (
      this.vanillaBlockLabels.get(runtimeId) ??
      this.customBlockLabels.get(runtimeId) ??
      `custom / inconnu (id=${runtimeId})`
    );
  }

  /**
   * `false` si le serveur ajoute des blocs avec des ID séquentiels : la palette est alors décalée,
   * et rien ne permet de reconnaître un bloc avec certitude.
   */
  public canIdentifyBlocks(): boolean {
    return this.vanillaBlockLabels.size > 0 && (this.blockNetworkIdsAreHashes || !this.serverHasCustomBlocks);
  }

  /** Nom complet d'un bloc sans ses états (`minecraft:soul_sand`), ou `null` s'il est inconnu. */
  public getBlockName(runtimeId: number): string | null {
    const label = this.vanillaBlockLabels.get(runtimeId) ?? this.customBlockLabels.get(runtimeId);
    return label?.split(' ')[0] ?? null;
  }

  /** Test d'appartenance d'un bloc aux cibles de minage choisies. */
  public createMiningFilter(targets: readonly MiningTarget[]): BlockFilter {
    const known = targets
      .map((target) => this.oreRuntimeIds.get(target) ?? this.idsByName.get(target))
      .filter((ids) => ids !== undefined);
    const custom = targets.includes('custom');
    return {
      has: (id) => known.some((ids) => ids.has(id)) || (custom && this.isCustomBlock(id))
    };
  }

  /** Bloc absent du jeu de base. Impossible à dire sans ID hashés, donc `false` dans ce cas. */
  private isCustomBlock(runtimeId: number): boolean {
    return (
      this.blockNetworkIdsAreHashes &&
      this.vanillaBlockLabels.size > 0 &&
      !this.airRuntimeIds.has(runtimeId) &&
      !this.vanillaBlockLabels.has(runtimeId)
    );
  }

  /**
   * Face d'un bloc en contact avec l'air ou l'eau (0 bas, 1 haut, 2 nord, 3 sud, 4 ouest, 5 est),
   * la plus proche de `origin`, ou `null` si le bloc est entièrement enfoui.
   */
  public findExposedFace(block: { x: number; y: number; z: number }, origin: Vec3): number | null {
    let best: number | null = null;
    let bestDistance = Infinity;
    FACE_OFFSETS.forEach(([dx, dy, dz], face) => {
      const id = this.getBlockRuntimeId(block.x + dx, block.y + dy, block.z + dz);
      if (id === undefined || !(this.airRuntimeIds.has(id) || this.waterRuntimeIds.has(id))) return;
      const distance = Math.hypot(
        block.x + 0.5 + dx / 2 - origin.x,
        block.y + 0.5 + dy / 2 - origin.y,
        block.z + 0.5 + dz / 2 - origin.z
      );
      if (distance < bestDistance) {
        bestDistance = distance;
        best = face;
      }
    });
    return best;
  }

  /**
   * Lance un rayon depuis la position des yeux `origin` selon `(yaw, pitch)` jusqu'à `maxDistance` blocs
   * et retourne le premier bloc non-air rencontré dans le cache local.
   */
  public raycastBlock(
    origin: Vec3,
    yaw: number,
    pitch: number,
    maxDistance: number = 6.0,
    step: number = 0.05
  ): RaycastHit | null {
    const yawRad = (yaw * Math.PI) / 180;
    const pitchRad = (pitch * Math.PI) / 180;
    const cosPitch = Math.cos(pitchRad);

    const dirX = -Math.sin(yawRad) * cosPitch;
    const dirY = -Math.sin(pitchRad);
    const dirZ = Math.cos(yawRad) * cosPitch;

    // Le bloc au niveau exact des yeux est quasi toujours de l'air : utile si la palette du serveur est décalée
    const eyeBlockId = this.getBlockRuntimeId(origin.x, origin.y, origin.z);

    let lastX = Number.NaN;
    let lastY = Number.NaN;
    let lastZ = Number.NaN;

    for (let dist = 0.1; dist <= maxDistance; dist += step) {
      const rx = Math.floor(origin.x + dirX * dist);
      const ry = Math.floor(origin.y + dirY * dist);
      const rz = Math.floor(origin.z + dirZ * dist);

      if (rx === lastX && ry === lastY && rz === lastZ) continue;
      lastX = rx;
      lastY = ry;
      lastZ = rz;

      const runtimeId = this.getBlockRuntimeId(rx, ry, rz);
      if (runtimeId === undefined) continue;
      if (this.airRuntimeIds.has(runtimeId)) continue;
      if (eyeBlockId !== undefined && runtimeId === eyeBlockId) continue;

      return {
        x: rx,
        y: ry,
        z: rz,
        runtimeId,
        name: this.getBlockLabel(runtimeId),
        distance: dist
      };
    }

    return null;
  }

  /**
   * Charge les `block_runtime_id` des cultures et les noms de blocs depuis `minecraft-data` (séquentiels et/ou hashés FNV1a-32).
   */
  public configureForVersion(version: string, usesHashes: boolean = this.blockNetworkIdsAreHashes): void {
    this.protocolVersion = version;
    this.blockNetworkIdsAreHashes = usesHashes;
    this.rebuildBlockIds(version, usesHashes);
  }

  /**
   * Traite les paquets `clientbound` liés au monde et aux blocs.
   */
  public onClientbound(name: string, params: Record<string, any>): void {
    switch (name) {
      case 'start_game': {
        this.reset();
        const usesHashes = Boolean(params.block_network_ids_are_hashes);
        this.configureForVersion(this.protocolVersion, usesHashes);
        this.readCustomBlocks(params.block_properties);
        break;
      }

      case 'change_dimension': {
        this.reset();
        break;
      }

      case 'level_chunk': {
        const cx = Number(params.x ?? 0);
        const cz = Number(params.z ?? 0);
        const subChunkCount = Number(params.sub_chunk_count ?? 0);
        const payload = params.payload;
        if (
          Buffer.isBuffer(payload) &&
          payload.length > 0 &&
          subChunkCount > 0 &&
          subChunkCount < 64
        ) {
          this.clearColumn(cx, cz);
          this.parseLevelChunk(cx, cz, getMinSubChunkY(params.dimension), subChunkCount, payload);
        }
        break;
      }

      case 'subchunk': {
        const origin = params.origin;
        const entries = params.entries;
        if (!origin || !Array.isArray(entries)) break;
        const ox = Number(origin.x ?? 0);
        const oy = Number(origin.y ?? 0);
        const oz = Number(origin.z ?? 0);

        for (const entry of entries) {
          const cx = ox + Number(entry.dx ?? 0);
          const cy = oy + Number(entry.dy ?? 0);
          const cz = oz + Number(entry.dz ?? 0);

          if (entry.result === 'success_all_air') {
            this.subChunks.delete(`${cx},${cy},${cz}`);
          } else if (entry.result === 'success' && Buffer.isBuffer(entry.payload)) {
            this.parseSingleSubChunk(cx, cy, cz, new BinaryReader(entry.payload));
          }
        }
        break;
      }

      case 'update_block': {
        const layer = Number(params.layer ?? 0);
        if (layer !== 0 || !params.position) break;
        this.setBlock(
          Math.floor(Number(params.position.x)),
          Math.floor(Number(params.position.y)),
          Math.floor(Number(params.position.z)),
          Number(params.block_runtime_id)
        );
        break;
      }

      case 'update_subchunk_blocks': {
        const blocks = params.blocks;
        if (!Array.isArray(blocks)) break;
        for (const b of blocks) {
          if (!b?.position) continue;
          this.setBlock(
            Math.floor(Number(b.position.x)),
            Math.floor(Number(b.position.y)),
            Math.floor(Number(b.position.z)),
            Number(b.runtime_id)
          );
        }
        break;
      }
    }
  }

  /**
   * Retourne le `block_runtime_id` à la coordonnée monde `(x, y, z)`, ou `undefined` si non chargé.
   */
  public getBlockRuntimeId(x: number, y: number, z: number): number | undefined {
    const bx = Math.floor(x);
    const by = Math.floor(y);
    const bz = Math.floor(z);

    const cx = Math.floor(bx / 16);
    const cy = Math.floor(by / 16);
    const cz = Math.floor(bz / 16);

    const sub = this.subChunks.get(`${cx},${cy},${cz}`);
    if (!sub) return undefined;

    const lx = ((bx % 16) + 16) % 16;
    const ly = ((by % 16) + 16) % 16;
    const lz = ((bz % 16) + 16) % 16;

    return sub[(lx << 8) | (lz << 4) | ly];
  }

  /**
   * Met à jour un bloc dans le cache local.
   */
  public setBlock(x: number, y: number, z: number, runtimeId: number): void {
    const cx = Math.floor(x / 16);
    const cy = Math.floor(y / 16);
    const cz = Math.floor(z / 16);
    const key = `${cx},${cy},${cz}`;

    let sub = this.subChunks.get(key);
    if (!sub) {
      sub = new Int32Array(4096);
      this.subChunks.set(key, sub);
    }

    const lx = ((x % 16) + 16) % 16;
    const ly = ((y % 16) + 16) % 16;
    const lz = ((z % 16) + 16) % 16;

    sub[(lx << 8) | (lz << 4) | ly] = runtimeId;
  }

  /**
   * Recherche tous les blocs dont le `runtimeId` est retenu par `targetIds` dans un rayon sphérique `radius`
   * autour de `origin` (ex: position des yeux du joueur), triés du plus proche au plus éloigné.
   */
  public findBlocksInRadius(
    origin: Vec3,
    radius: number,
    targetIds: BlockFilter
  ): FoundBlock[] {
    const results: FoundBlock[] = [];
    const rSq = radius * radius;

    const minX = Math.floor(origin.x - radius);
    const maxX = Math.ceil(origin.x + radius);
    const minY = Math.floor(origin.y - radius);
    const maxY = Math.ceil(origin.y + radius);
    const minZ = Math.floor(origin.z - radius);
    const maxZ = Math.ceil(origin.z + radius);

    for (let x = minX; x <= maxX; x++) {
      const dx = x + 0.5 - origin.x;
      const dxSq = dx * dx;
      if (dxSq > rSq) continue;

      for (let z = minZ; z <= maxZ; z++) {
        const dz = z + 0.5 - origin.z;
        const dxzSq = dxSq + dz * dz;
        if (dxzSq > rSq) continue;

        for (let y = minY; y <= maxY; y++) {
          const dy = y + 0.5 - origin.y;
          const distSq = dxzSq + dy * dy;
          if (distSq > rSq) continue;

          const runtimeId = this.getBlockRuntimeId(x, y, z);
          if (runtimeId !== undefined && targetIds.has(runtimeId)) {
            results.push({ x, y, z, runtimeId, distSq });
          }
        }
      }
    }

    results.sort((a, b) => a.distSq - b.distSq);
    return results;
  }

  private rebuildBlockIds(version: string, usesHashes: boolean): void {
    this.cropRuntimeIds.clear();
    for (const crop of Object.keys(CROPS)) {
      this.cropRuntimeIds.set(crop, { all: new Set(), mature: new Set() });
    }
    this.vanillaBlockLabels.clear();
    this.airRuntimeIds.clear();
    this.airRuntimeIds.add(0);
    this.waterRuntimeIds.clear();
    this.oreRuntimeIds.clear();
    this.idsByName.clear();
    for (const ore of Object.keys(ORES)) this.oreRuntimeIds.set(ore, new Set());

    try {
      const mcData = minecraftData(`bedrock_${version}`) as {
        blockStates?: Array<{
          name: string;
          version?: number;
          states?: Record<string, { type?: string; value?: unknown }>;
        }>;
      } | null;

      const states = mcData?.blockStates;
      if (!Array.isArray(states)) return;

      for (let i = 0; i < states.length; i++) {
        const s = states[i];
        if (!s) continue;

        const runtimeId = usesHashes
          ? fnv1a32(encodeCanonicalBlockStateNbt(s.name, s.states)) | 0
          : i;

        const stateStr = s.states
          ? Object.entries(s.states)
              .map(([k, v]) => `${k}=${String(v?.value ?? '')}`)
              .join(', ')
          : '';
        this.addNamedId(`minecraft:${s.name}`, runtimeId);
        for (const [key, state] of Object.entries(s.states ?? {})) {
          this.addNamedId(`minecraft:${s.name}[${key}=${String(state?.value ?? '')}]`, runtimeId);
        }
        this.vanillaBlockLabels.set(
          runtimeId,
          stateStr ? `minecraft:${s.name} [${stateStr}]` : `minecraft:${s.name}`
        );

        if (s.name === 'air' || s.name === 'cave_air' || s.name === 'void_air') {
          this.airRuntimeIds.add(runtimeId);
        }

        if (s.name === 'water' || s.name === 'flowing_water') {
          this.waterRuntimeIds.add(runtimeId);
        }

        for (const [ore, names] of Object.entries(ORES)) {
          if ((names as readonly string[]).includes(s.name)) this.oreRuntimeIds.get(ore)?.add(runtimeId);
        }

        const cropName = s.name.replace('minecraft:', '');
        const cropIds = this.cropRuntimeIds.get(cropName);
        if (cropIds) {
          const { stateKey, matureValue } = CROPS[cropName as CropName];
          cropIds.all.add(runtimeId);
          if (Number(s.states?.[stateKey]?.value) === matureValue) {
            cropIds.mature.add(runtimeId);
          }
        }
      }
    } catch (err) {
      // Sans palette fiable, impossible de distinguer un plant mûr : mieux vaut ne rien cibler.
      console.warn(`[WorldTracker] Palette de blocs indisponible pour la version ${version}:`, err);
    }
  }

  /** Oublie une colonne avant de la relire : un subchunk vide ne contient aucune donnée à réécrire. */
  private clearColumn(cx: number, cz: number): void {
    for (let cy = -4; cy < 20; cy++) {
      this.subChunks.delete(`${cx},${cy},${cz}`);
    }
  }

  /** Retrouve l'ID de chaque état des blocs ajoutés par le serveur, pour pouvoir les nommer. */
  private readCustomBlocks(blockProperties: unknown): void {
    this.customBlockLabels.clear();
    const blocks = Array.isArray(blockProperties) ? blockProperties : [];
    this.serverHasCustomBlocks = blocks.length > 0;
    if (!this.blockNetworkIdsAreHashes) return;

    for (const block of blocks) {
      let states: Array<Record<string, { type: string; value: unknown }>> = [{}];
      const properties = block?.state?.value?.properties?.value?.value;
      for (const property of Array.isArray(properties) ? properties : []) {
        const name = property?.name?.value;
        const type = property?.enum?.value?.type;
        const values = property?.enum?.value?.value;
        if (typeof name !== 'string' || typeof type !== 'string' || !Array.isArray(values)) continue;
        if (states.length * values.length > 4096) break;
        states = states.flatMap((state) => values.map((value: unknown) => ({ ...state, [name]: { type, value } })));
      }
      for (const state of states) {
        const id = fnv1a32(encodeCanonicalBlockStateNbt(String(block?.name), state)) | 0;
        this.customBlockLabels.set(id, String(block?.name));
        this.addNamedId(String(block?.name), id);
      }
    }
  }

  private addNamedId(name: string, id: number): void {
    const ids = this.idsByName.get(name);
    if (ids) ids.add(id);
    else this.idsByName.set(name, new Set([id]));
  }

  private parseLevelChunk(
    cx: number,
    cz: number,
    minSubChunkY: number,
    subChunkCount: number,
    payload: Buffer
  ): void {
    const reader = new BinaryReader(payload);
    for (let i = 0; i < subChunkCount; i++) {
      if (reader.remaining() < 2) break;
      const defaultCy = minSubChunkY + i;
      const ok = this.parseSingleSubChunk(cx, defaultCy, cz, reader);
      if (!ok) break;
    }
  }

  private parseSingleSubChunk(
    cx: number,
    defaultCy: number,
    cz: number,
    reader: BinaryReader
  ): boolean {
    try {
      const version = reader.readU8();
      if (version !== 8 && version !== 9) {
        return false;
      }

      const storageCount = reader.readU8();
      const cy = version === 9 ? reader.readI8() : defaultCy;

      for (let layer = 0; layer < storageCount; layer++) {
        const header = reader.readU8();
        const isRuntime = (header & 1) === 1;
        const bitsPerBlock = header >> 1;

        if (!isRuntime) {
          // Palette NBT persistante (rare sur réseau) : on abandonne proprement ce chunk sans erreur
          return false;
        }

        if (bitsPerBlock === 0) {
          const singleId = reader.readZigZag32();
          if (layer === 0) {
            const arr = new Int32Array(4096);
            arr.fill(singleId);
            this.subChunks.set(`${cx},${cy},${cz}`, arr);
          }
          continue;
        }

        const blocksPerWord = Math.floor(32 / bitsPerBlock);
        const wordCount = Math.ceil(4096 / blocksPerWord);
        const mask = (1 << bitsPerBlock) - 1;

        const words = new Uint32Array(wordCount);
        for (let w = 0; w < wordCount; w++) {
          words[w] = reader.readU32LE();
        }

        const paletteSize = reader.readZigZag32();
        if (paletteSize <= 0 || paletteSize > 65536) {
          return false;
        }

        const palette = new Int32Array(paletteSize);
        for (let p = 0; p < paletteSize; p++) {
          palette[p] = reader.readZigZag32();
        }

        if (layer === 0) {
          const blocks = new Int32Array(4096);
          let idx = 0;
          for (let w = 0; w < wordCount && idx < 4096; w++) {
            let word = words[w]!;
            for (let b = 0; b < blocksPerWord && idx < 4096; b++) {
              const paletteIndex = word & mask;
              blocks[idx++] = palette[paletteIndex] ?? 0;
              word >>>= bitsPerBlock;
            }
          }
          this.subChunks.set(`${cx},${cy},${cz}`, blocks);
        }
      }

      return true;
    } catch {
      return false;
    }
  }
}
