# Bedrock MITM — Infrastructure d'Automatisation en Arrière-Plan

Serveur local **Man-in-the-Middle (MITM)** en TypeScript/Node.js pour **Minecraft Bedrock Edition**, basé sur [`bedrock-protocol`](https://github.com/PrismarineJS/bedrock-protocol).

Conçu pour exécuter des modules d'automatisation directement au niveau réseau **sans simulation clavier/souris**, avec **continuité transparente lors d'un Alt-Tab** (génération autonome de paquets `player_auth_input` à 20 TPS et resynchronisation instantanée du client local au retour en jeu).

---

## Prérequis

- **Node.js 20+**
- **Minecraft Bedrock Edition** (Windows 10/11 UWP/GDK, mobile ou console sur le même LAN)
- **Windows uniquement (Connexion locale `127.0.0.1`) :** Autoriser le loopback réseau pour l'application UWP Minecraft Bedrock.

### Autoriser le Loopback UWP sur Windows (Obligatoire sur le même PC)

Par défaut, Windows bloque les connexions réseau locales (`127.0.0.1` / `localhost`) émises par les applications UWP/Microsoft Store. Ouvrez **PowerShell en tant qu'Administrateur** et exécutez :

```powershell
CheckNetIsolation LoopbackExempt -a -n="Microsoft.MinecraftUWP_8wekyb3d8bbwe"
```

*(Alternative par SID applicatif si nécessaire)* :
```powershell
CheckNetIsolation.exe LoopbackExempt -a -p=S-1-15-2-1958404141-86561845-1752920682-3514627264-368642714-62675701-733520436
```

Pour vérifier que l'exemption est bien active :
```powershell
CheckNetIsolation LoopbackExempt -s
```

---

## Installation

```bash
npm install
```

Copiez ou adaptez `config.json` (initialisé depuis `config.example.json`) :

```json
{
  "host": "play.exemple.com",
  "port": 19132,
  "version": "1.26.70",
  "offline": false,
  "listenHost": "0.0.0.0",
  "listenPort": 19132,
  "profilesFolder": "./profiles",
  "commandPrefix": ".",
  "clientTimeoutMs": 200
}
```

> **Note sur `version` :** Laissez `"1.26.70"` (ou la version exacte du serveur cible), ou mettez `""` pour utiliser automatiquement la version courante supportée par `bedrock-protocol`.
> **Attention aux conflits de port :** Si vous hébergez également un serveur Bedrock dédié (BDS) sur la même machine, assurez-vous que `port` (ex: `19133` pour BDS) est différent de `listenPort` (`19132` pour le serveur local).

### Surcharge par variables d'environnement (`.env`)

Un fichier `.env` à la racine (ou des variables d'environnement) est prioritaire sur `config.json` :

| Variable | Option de `config.json` |
| :--- | :--- |
| `REMOTE_HOST` / `REMOTE_PORT` | `host` / `port` |
| `BEDROCK_VERSION` | `version` |
| `OFFLINE_MODE` (`true` / `false`) | `offline` |
| `LISTEN_HOST` / `LISTEN_PORT` | `listenHost` / `listenPort` |
| `PROFILES_FOLDER` | `profilesFolder` |
| `COMMAND_PREFIX` | `commandPrefix` |
| `CLIENT_TIMEOUT_MS` | `clientTimeoutMs` |
| `WEBRTC_BACKEND` (`werift`) | aucune : force l'ancien moteur WebRTC pour la liaison aux serveurs |

---

## Démarrage

Double-cliquez sur **`Lancer Bedrock MITM.bat`** (ou lancez `npm run dev`) : l'interface s'ouvre dans une fenêtre dédiée. Gardez la fenêtre de terminal ouverte, la fermer arrête le serveur local.

### Interface

L'interface a quatre onglets. Un carré jaune signale un onglet dont un module est activé.

- **Serveur :** entrez une adresse (`play.exemple.com`) ou une IP, avec son port et sa version. `adresse:port` est aussi accepté. Enregistrez vos favoris, puis cliquez dessus pour les reprendre.
- **Farm :** un interrupteur par module de farm. Cliquez sur un module pour régler :
  - le délai entre deux plants, de 0,5 à 20 ticks (0,5 = 40 plants/s, 1 = 20/s, 2 = 10/s) ;
  - la portée autour de vos pieds, de 1 à 8 blocs. Le serveur peut refuser les blocs trop éloignés ;
  - pour `allcrops`, les cultures à casser.
- **Minage :** un interrupteur par module. Cliquez dessus pour régler les blocs à miner, la vitesse (de 0,5 à 20 blocs par seconde) et la portée (de 1 à 8 blocs).
- **Onglet d'un serveur :** apparaît entre **Minage** et **Debug** quand l'adresse choisie a ses propres modules (voir *Modules réservés à un serveur*).
- **Debug :** modules d'inspection et journal du serveur local.
- **Activation :** un module activé démarre dès votre arrivée sur le serveur.
- **Démarrer le serveur :** lance le serveur local avec ces choix. Si une connexion Microsoft est nécessaire, le code s'affiche dans l'interface.
- **En cours de partie :** les réglages des modules s'appliquent immédiatement. Le serveur se change une fois le serveur local arrêté.

Les choix sont enregistrés dans `settings.json` (exclu de Git). L'adresse, le port et la version de `config.json` ne servent qu'au premier lancement et au mode sans interface ; ses autres options restent utilisées.

L'interface n'est accessible que depuis ce PC (`127.0.0.1:19180`, ou un autre port si celui-ci est pris). Variable `UI_PORT` pour changer de port, option `--no-open` pour ne pas ouvrir la fenêtre.

### Sans interface
```bash
npm run headless
```
Utilise le serveur de `config.json` et les réglages de modules enregistrés depuis l'interface.

### Vérification du typage TypeScript
```bash
npm run typecheck
```

### Build de production
```bash
npm run build
node dist/index.js
```

---

## Connexion & Authentification Xbox Live (Bedrock 1.26+ NetherNet & RakNet)

Depuis **Minecraft Bedrock 1.26.50+ / 1.26.70+**, le jeu utilise **NetherNet (signalisation HTTP `/v1/join` sur TCP + WebRTC sur UDP)** à la place de RakNet :
- Le serveur local détecte automatiquement si le serveur distant utilise **NetherNet HTTP (`/v1/join`)** ou **RakNet**.
- Le serveur local expose localement **`GET /v1/join`** et **`POST /v1/join/{networkId}`** sur `listenPort` (`TCP 19132`), ce qui évite l'erreur **Terracotta** dans l'onglet **Serveurs**.
- **Note sur l'onglet LAN sur le même PC :** Lorsque Minecraft est ouvert sur le même PC Windows, `Minecraft.Windows.exe` occupe déjà lui-même le port de découverte LAN `UDP 7551`. Sur la même machine, passez donc toujours par l'onglet **Serveurs -> `127.0.0.1` : `19132`** après avoir activé `CheckNetIsolation` ci-dessus !

1. Vérifiez avoir exécuté la commande `CheckNetIsolation` ci-dessus en **PowerShell Administrateur**, puis redémarrez Minecraft si nécessaire.
2. Lancez le serveur local avec `npm.cmd run dev` (pensez à arrêter toute ancienne instance avec `Ctrl+C`).
3. Dans **Minecraft Bedrock**, allez dans **Jouer -> Serveurs -> Ajouter un serveur** :
   - **Nom :** `prox`
   - **Adresse :** `127.0.0.1`
   - **Port :** `19132` (ou `listenPort` configuré)
4. **Première connexion :**
   - Si Minecraft affiche un avertissement de certificat/identité du serveur local (*Trust On First Use / TOFU*), acceptez-le (la clé du serveur local est sauvegardée dans `./profiles/mitm-nethernet-key.pem`).
   - En mode `offline: false`, le code Microsoft (`https://www.microsoft.com/link`) s'affiche **à la fois sur l'écran Minecraft et dans la console du serveur local**. Validez-le dans votre navigateur puis cliquez à nouveau sur **Rejoindre** (les jetons restent en cache dans `./profiles`).

---

## Commandes Privées en Jeu

Toutes les commandes commençant par le préfixe configuré (par défaut `.`) sont interceptées par `CommandManager` (`des.canceled = true`) et **ne sont jamais envoyées au serveur distant** :

| Commande | Description |
| :--- | :--- |
| `.help` | Affiche la liste des commandes locales du serveur local. |
| `.status` | Affiche le mode (`Client` / `Autonome`), la position, la rotation, le tick courant, le slot actif, l'état du logger et les modules activés. |
| `.modules` | Liste tous les modules enregistrés et leur état (`[ON]` / `[OFF]`). |
| `.toggle <nom>` | Active ou désactive un module (ex: `.toggle mining`). |
| `.afk` | Force ou quitte manuellement le mode autonome (bloque les inputs du client local). |
| `.log on` | Journalise les paquets utiles (bruit réseau masqué) dans une fenêtre dédiée. |
| `.log advanced` | Journalise **tous** les paquets, sans filtre de bruit. |
| `.log off` | Désactive la journalisation. |
| `.log filter <mot>` | Ne garde que les paquets dont le nom contient `<mot>` (ex : `item`, `form`). |
| `.log filter clear` | Supprime le filtre. |

---

## Modules Intégrés

Tous les modules sont désactivés par défaut. Ils s'activent depuis l'interface ou en jeu avec `.toggle <nom>`, et sont coupés automatiquement à la déconnexion.

**Modules de jeu** (`src/modules/game/`)

| Module | Description |
| :--- | :--- |
| `allcrops` | Farm toutes les cultures (sauf netherwart) |
| `potato` | Farm patates |
| `carrot` | Farm carottes |
| `beetroot` | Farm betteraves |
| `wheat` | Farm blé |
| `netherwart` | Farm netherwart |
| `mining` | Mine les minerais et les blocs ajoutés par le serveur |

**Modules de debug** (`src/modules/debug/`)

| Module | Description |
| :--- | :--- |
| `lookblock` | Fenêtre dédiée affichant le bloc visé et son `block_runtime_id`. |
| `helditem` | Fenêtre dédiée affichant l'objet tenu en main (nom, ID, quantité, NBT). |

### Modules de farm (`potato`, `carrot`, `beetroot`, `wheat`, `netherwart`, `allcrops`)

Ils partagent la même base (`CropFarmModule`) et ne diffèrent que par les plantes ciblées. `allcrops` récolte patates, carottes, betteraves et blé en même temps, le plant mûr le plus proche en premier.

- Fonctionnent au premier plan (l'action est ajoutée au `player_auth_input` du client) comme en mode autonome (Alt-Tab ou `.afk`).
- Ne ciblent que les plants mûrs : `growth = 7`, ou `age = 3` pour les verrues du Nether.
- Cassent autour des pieds du joueur, dans la portée choisie (4,5 blocs par défaut).
- Plusieurs modules peuvent être actifs ensemble : ils se partagent la même cadence, avec priorité dans l'ordre du tableau.
- La zone est centrée sur les pieds du joueur et suit ses déplacements : la cible est choisie avec la position la plus récente.
- Respectent le délai choisi entre deux plants (0,5 tick par défaut, soit 40 par seconde et 2 par paquet), du plus proche au plus éloigné, et attendent 600 ms avant de retenter la même coordonnée.
- À la désactivation, affichent les casses envoyées, acceptées et refusées par le serveur (vérifiées 600 ms après l'envoi).
- N'écrasent jamais une interaction manuelle déjà présente dans le tick.
- **Limites actuelles :** ils ne replantent pas et ne déplacent pas le joueur.
- **Attention :** beaucoup de serveurs interdisent la récolte automatique. Vérifiez le règlement avant de les activer.

### `mining`

- Mine un bloc à la fois, du plus proche au plus éloigné : charbon, fer, cuivre, or, redstone, lapis, diamant, émeraude, quartz et débris antiques, avec leurs variantes.
- « Blocs ajoutés par le serveur » vise tout bloc absent du jeu de base, **y compris les machines et décorations posées par des joueurs**. À décocher près d'une base.
- Réglages : blocs à miner, vitesse de minage (de 0,5 à 20 blocs par seconde, 2 par défaut, à adapter à la pioche) et portée (5 blocs par défaut).
- Vise tous les blocs à portée, même enfouis, et les reprend quand ils réapparaissent. Ne casse jamais le bloc sous vos pieds.
- Un bloc refusé par le serveur est laissé de côté pendant 30 secondes.
- Ne choisit pas la pioche et ne déplace pas le joueur.
- **Limite :** si le serveur ajoute des blocs sans utiliser d'ID hashés (`lookblock` affiche `IDs hashés: NON`), les blocs ne peuvent pas être reconnus et le module ne casse rien.

### `lookblock`

- Bloc visé (portée 6 blocs) : coordonnées, distance, `block_runtime_id` et nom vanilla si connu.
- Blocs aux pieds et sous les pieds, et dernier bloc cliqué ou cassé.
- Pratique pour relever les ID exacts sur un serveur moddé.

### `helditem`

- Slot actif, nom (items moddés compris, via `item_registry`), `network_id`, quantité, metadata, `stack_id`, `block_runtime_id` et données NBT.

---

## Journaux et Fenêtres Dédiées

Sous Windows, le logger, `lookblock` et `helditem` ouvrent chacun une fenêtre PowerShell qui suit un fichier de `logs/`. Sur les autres systèmes, seul le chemin du fichier est affiché dans la console.

| Fichier | Contenu |
| :--- | :--- |
| `logs/packets.log` | Paquets journalisés (vidé à la première activation du logger après chaque lancement du serveur local). |
| `logs/lookblock.txt` | Dernier affichage de `lookblock`. |
| `logs/helditem.txt` | Dernier affichage de `helditem`. |
| `logs/connexion-refusee.json` | Diagnostic de la dernière connexion refusée par un serveur (noms et types des champs, sans leurs valeurs). |
| `logs/liaison-echouee.json` | Diagnostic de la dernière liaison réseau NetherNet qui n'a pas pu s'ouvrir (étapes et réponse du serveur, sans les secrets de session). |

> `logs/` peut contenir votre pseudo, votre XUID et vos messages, et `profiles/` vos jetons de connexion. Les deux dossiers sont exclus de Git : ne les partagez pas.

---

## Suivi du Monde et de l'Inventaire

- **`WorldTracker`** garde en cache les blocs reçus du serveur (`level_chunk`, `subchunk`, `update_block`, `update_subchunk_blocks`). Il gère les ID de blocs séquentiels et hashés (FNV1a-32), et fournit `getBlockRuntimeId`, `getBlockLabel`, `raycastBlock` et `findBlocksInRadius`. Depuis un module : `this.mitm.world`.
- **`PlayerState`** suit la position, la rotation, le tick, le slot actif, l'inventaire et le registre d'items du serveur (`getCurrentHeldItem`, `getItemName`). Depuis un module : `this.state`.

## Compatibilité avec les Serveurs Moddés

Les paquets non modifiés sont relayés octet par octet, sans re-sérialisation. Un paquet custom impossible à décoder est relayé tel quel, sans déconnecter le joueur.

---

## Transferts entre Serveurs (Lobby -> Serveur de Jeu)

Certains serveurs font passer par un lobby, puis envoient le jeu vers un autre serveur avec un paquet `transfer`. Sans traitement, Minecraft s'y connecterait directement et quitterait le serveur local.

1. Le serveur local remplace l'adresse du `transfer` par la sienne : Minecraft se reconnecte au serveur local.
2. Le serveur local se connecte lui-même au serveur demandé, en détectant à nouveau son transport (NetherNet ou RakNet).
3. Les modules actifs avant le transfert sont réactivés à l'arrivée. Le mode `.afk` est, lui, désactivé.

Cela fonctionne aussi pour un retour au lobby ou plusieurs transferts de suite. Après une déconnexion, la connexion suivante repart du serveur choisi dans l'interface.

**Limite :** seules les adresses IPv4 et les noms de domaine sont pris en charge. Pour une autre destination, le journal affiche `[Transfert] Adresse non prise en charge` et le client quitte le serveur local.

---

## Fonctionnement du Mode Alt-Tab (`TakeoverManager`)

1. **Détection automatique :** Dès que vous faites `Alt-Tab` (ou réduisez la fenêtre Minecraft), le client UWP cesse d'émettre `player_auth_input`. Au-delà de `200 ms` (configurable via `clientTimeoutMs`), le serveur local bascule en **mode autonome**.
2. **Maintien à 20 TPS :** `TickLoop` (compensé en dérive via `performance.now()`) incrémente `currentTick` de `+1n` toutes les `50 ms`, exécute `onTick(tick, state)` sur les modules actifs, et envoie des paquets `player_auth_input` valides au serveur tout en bloquant d'éventuels paquets sporadiques du client en arrière-plan.
3. **Reprise & Resynchronisation :** Dès que vous revenez sur la fenêtre Minecraft (reprise d'un flux stable à 20 TPS) ou désactivez `.afk`, le serveur local coupe l'envoi autonome et envoie immédiatement `move_player` + `mob_equipment` au client local afin d'aligner sa position, son orientation et son slot actif sur l'état exact du serveur.

---

## Créer un Nouveau Module

Créez une classe héritant de `BotModule` dans `src/modules/game/` (action en jeu) ou `src/modules/debug/` (inspection), puis ajoutez-la à la liste correspondante de `src/modules/createModules.ts`. Elle apparaît alors en jeu et dans l'interface.

- **Module réservé à un serveur :** voir la section suivante.
- **Hooks à surcharger :** `onEnable`, `onDisable`, `onTick`, `onClientbound`, `onServerbound`.
- **Méthodes utilitaires :** `sendChat`, `sendCommand`, `selectSlot`, `sendLocalMessage`.
- **Modifier un paquet :** changez `params`, puis mettez `des.modified = true`. Sans cela, le paquet d'origine est relayé.
- **Bloquer un paquet :** mettez `des.canceled = true`.
- **Réglages propres au module :** implémentez `CustomizableModule` (`src/modules/ModuleOptions.ts`). Ils apparaissent dans l'interface et sont enregistrés dans `settings.json`.


```ts
import { BotModule } from '../BotModule.js';
import type { PlayerState } from '../../state/PlayerState.js';

export class AutoLookModule extends BotModule {
  constructor() {
    super('autolook', 'Exemple de rotation continue en arrière-plan.');
  }

  public override onTick(tick: bigint, state: PlayerState): void {
    if (this.mitm.takeover.isAutonomous) {
      state.setRotation((state.yaw + 2) % 360, state.pitch);
    }
  }
}
```

### Modules réservés à un serveur

Créez un dossier par serveur dans `src/private/` (exclu de Git), avec un fichier `index.ts` :

```ts
import type { ServerModules } from '../../modules/ServerModules.js';
import { MonModule } from './MonModule.js';

export const serverModules: ServerModules = {
  name: 'Exemple',
  hosts: ['exemple.com'],
  createModules: () => [new MonModule()]
};
```

- Le dossier est détecté au lancement, sans rien modifier d'autre.
- Son onglet porte le nom `name` et n'apparaît que si l'adresse choisie correspond à `hosts` (sous-domaines compris, donc `play.exemple.com` aussi).
- Ses modules n'existent que sur ce serveur : ailleurs, ils ne démarrent pas et n'apparaissent pas dans `.modules`.
- Donnez à chaque module un nom unique, même d'un serveur à l'autre.

---

## Structure du Projet

```text
src/
├── index.ts                  Démarrage, avec ou sans interface
├── config.ts                 Lecture de config.json et .env
├── commands/CommandManager   Commandes privées du chat
├── core/
│   ├── MitmServer            Relais client <-> serveur et réglages des modules
│   ├── NethernetHttpBridge   Signalisation NetherNet (/v1/join + WebRTC)
│   ├── TakeoverManager       Mode autonome et resynchronisation
│   └── TickLoop              Boucle à 20 TPS
├── modules/                  BotModule, ModuleManager, ModuleOptions et createModules
│   ├── game/                 Récolte et minage
│   └── debug/                Inspection : lookblock et helditem
├── private/                  Modules réservés à un serveur, un dossier chacun, exclus de Git
├── settings/                 Validation et enregistrement de settings.json
├── state/                    PlayerState et WorldTracker
├── ui/                       Serveur local de l'interface et pilotage du serveur local
└── utils/                    PacketLogger et LiveConsoleWindow
ui/index.html                 Page de l'interface
```
