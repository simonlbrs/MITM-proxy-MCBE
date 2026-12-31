# Bedrock MITM — Infrastructure d'Automatisation en Arrière-Plan

Serveur local **Man-in-the-Middle (MITM)** en TypeScript/Node.js pour **Minecraft Bedrock Edition**, basé sur [`bedrock-protocol`](https://github.com/PrismarineJS/bedrock-protocol).

Conçu pour exécuter des modules d'automatisation directement au niveau réseau **sans simulation clavier/souris**, avec **continuité transparente lors d'un Alt-Tab** (génération autonome de paquets `player_auth_input` à 20 TPS et resynchronisation instantanée du client local au retour en jeu).

---

## Installation pas à pas (Windows)

Aucune connaissance technique n'est nécessaire. Suivez les étapes dans l'ordre : les quatre premières ne sont à faire qu'une fois.

**Il vous faut :** un PC sous Windows 10 ou 11 (64 bits), Minecraft Bedrock, un compte Microsoft avec le jeu, et Internet.

### 1. Installer Node.js

Node.js est le logiciel gratuit qui fait fonctionner le programme. `npm` est installé avec lui, il n'y a rien d'autre à télécharger.

1. Allez sur <https://nodejs.org/fr/download>.
2. Gardez la version marquée **LTS** et cliquez sur le bouton **Installateur** qui se termine par **(.msi)**.
3. Ouvrez le fichier téléchargé et cliquez sur **Next** à chaque étape, sans rien changer, puis sur **Install** et **Finish**.

> Si une page propose d'installer des outils supplémentaires (*Tools for Native Modules*), laissez la case décochée.

### 2. Télécharger Bedrock MITM

1. En haut de cette page GitHub, cliquez sur le bouton vert **Code**, puis sur **Download ZIP**.
2. Ouvrez votre dossier **Téléchargements**, faites un clic droit sur le fichier ZIP, puis **Extraire tout...** et **Extraire**.
3. Déplacez le dossier obtenu où vous voulez, par exemple dans **Documents**.

> N'ouvrez pas le programme directement depuis le ZIP : il doit d'abord être extrait.

### 3. Autoriser Minecraft à se connecter à votre PC

Windows empêche par défaut Minecraft de se connecter à un programme du même PC. Une seule commande suffit à l'autoriser :

1. Cliquez sur **Démarrer**, tapez `powershell`, faites un clic droit sur **Windows PowerShell**, puis **Exécuter en tant qu'administrateur**. Répondez **Oui**.
2. Copiez cette ligne, collez-la dans la fenêtre bleue (clic droit pour coller), puis appuyez sur **Entrée** :

   ```powershell
   CheckNetIsolation LoopbackExempt -a -n="Microsoft.MinecraftUWP_8wekyb3d8bbwe"
   ```

3. Fermez la fenêtre. Si Minecraft était ouvert, redémarrez-le.

### 4. Lancer le programme

1. Dans le dossier extrait, double-cliquez sur **`Lancer Bedrock MITM.bat`**.
2. Si Windows affiche « Windows a protégé votre ordinateur », cliquez sur **Informations complémentaires**, puis **Exécuter quand même**. Ce message est normal pour un fichier téléchargé.
3. La première fois, attendez quelques minutes : le programme télécharge ce dont il a besoin. Les lignes `npm warn` sont sans gravité.
4. Si le pare-feu Windows pose une question, autorisez les **réseaux privés** uniquement.
5. L'interface s'ouvre toute seule.

**Gardez la fenêtre noire ouverte** pendant que vous jouez : la fermer arrête le programme.

### 5. Choisir un serveur

1. Dans l'onglet **Serveur**, entrez l'adresse du serveur où vous voulez jouer, par exemple `play.exemple.com`. Le port est presque toujours `19132`.
2. Dans les autres onglets, activez les modules voulus.
3. Cliquez sur **Démarrer le serveur**.
4. La première fois, un code Microsoft s'affiche. Cliquez sur le lien, entrez le code et connectez-vous avec le compte qui possède Minecraft.

### 6. Rejoindre depuis Minecraft

1. Dans Minecraft, allez dans **Jouer**, onglet **Serveurs**, puis **Ajouter un serveur**.
2. Remplissez les champs :
   - **Nom :** `Bedrock MITM`
   - **Adresse :** `127.0.0.1`
   - **Port :** `19132`
3. Enregistrez, puis rejoignez ce serveur. Si Minecraft demande de faire confiance au serveur, acceptez.

Vous arrivez sur le serveur choisi à l'étape 5. Tapez `.help` dans le chat pour voir les commandes.

**Les fois suivantes :** double-cliquez sur `Lancer Bedrock MITM.bat`, cliquez sur **Démarrer le serveur**, puis rejoignez `Bedrock MITM` dans Minecraft. Pour changer de serveur, changez l'adresse dans l'interface, jamais dans Minecraft.

> **Attention :** beaucoup de serveurs interdisent l'automatisation et peuvent vous bannir. Lisez leur règlement.

### En cas de problème

| Ce que vous voyez | Que faire |
| :--- | :--- |
| « Node.js n'est pas installe » | Refaites l'étape 1, puis relancez le programme. Si le message reste, redémarrez le PC. |
| « Votre version de Node.js est trop ancienne » | Refaites l'étape 1 : la nouvelle version remplace l'ancienne. |
| « Extrayez d'abord le fichier ZIP » | Refaites l'étape 2. |
| « L'installation a echoue » | Vérifiez votre connexion Internet, supprimez le dossier `node_modules` s'il existe, puis relancez. |
| La fenêtre noire se ferme toute seule | Vérifiez que le ZIP est bien extrait, puis relancez. |
| Minecraft ne trouve pas `127.0.0.1` | Vérifiez que l'interface indique que le serveur est démarré, refaites l'étape 3, puis redémarrez Minecraft. |
| Le port `19132` est déjà utilisé | Fermez l'autre fenêtre de Bedrock MITM ou l'autre serveur Minecraft ouvert sur ce PC. |

### Mettre à jour

1. Fermez le programme et téléchargez à nouveau le ZIP (étape 2).
2. Copiez de l'ancien dossier vers le nouveau `settings.json` et le dossier `profiles`, pour garder vos réglages et votre connexion.

**Ne partagez jamais le dossier `profiles`** : il contient votre connexion Microsoft.

---

## Utilisation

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

---

## Configuration avancée

Facultatif : l'interface suffit pour un usage normal. Pour changer les autres options, copiez `config.example.json` sous le nom `config.json`, puis modifiez-le :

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

## Pour les développeurs

Node.js 20 ou plus récent.

```bash
npm install
npm run dev
```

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
- **Note sur l'onglet LAN sur le même PC :** Lorsque Minecraft est ouvert sur le même PC Windows, `Minecraft.Windows.exe` occupe déjà lui-même le port de découverte LAN `UDP 7551`. Sur la même machine, passez donc toujours par l'onglet **Serveurs -> `127.0.0.1` : `19132`** après l'étape 3 de l'installation.

- **Certificat du serveur local :** à la première connexion, Minecraft peut demander de lui faire confiance (*Trust On First Use*). Sa clé est conservée dans `./profiles/mitm-nethernet-key.pem`.
- **Code Microsoft :** avec `offline: false`, il s'affiche dans l'interface, sur l'écran de Minecraft et dans la console. Une fois validé, rejoignez à nouveau le serveur. Les jetons restent dans `./profiles`.
- **Autorisation Windows :** pour vérifier l'étape 3 de l'installation, lancez `CheckNetIsolation LoopbackExempt -s`. Si le nom de l'application n'est pas reconnu, utilisez son SID :

  ```powershell
  CheckNetIsolation.exe LoopbackExempt -a -p=S-1-15-2-1958404141-86561845-1752920682-3514627264-368642714-62675701-733520436
  ```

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
