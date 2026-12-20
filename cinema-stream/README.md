# Cinema Setup — Diffusion Zone Club Cinéma

Le service `cinema-stream` expose un flux HLS continu via :

```
https://${STORAGE_SUBDOMAIN}.${DOMAIN}/cinema-live/live.m3u8
```

Pour partager ce flux dans un voice Discord, on l'ingère côté machine cliente vers une caméra virtuelle, puis on partage cette caméra dans Discord. Trois chemins selon ta plateforme.

## 1. Démarrer le serveur HLS

```bash
npm run cinema:rebuild  # première fois
npm run cinema:logs     # suivre les logs
```

Le service va :
1. Sonder **tous** les films VF (`ffprobe`, 4 en parallèle) et mettre à jour `duration_sec` quand elle diffère : ~30 s à chaque boot. Le cache n'est jamais cru sur parole — un cache rempli d'une ancienne version du fichier faisait dériver l'image du titre incrusté et du statut Discord
2. Calculer la position courante depuis `PLAYLIST_START`
3. Lancer un ffmpeg long-running qui écrit le HLS dans `/media/public/symlinks/cinema-live/`
4. lighttpd existant le sert automatiquement

### Incrustation : titre + horloge

Le flux est déjà réencodé (`libx264 veryfast`), donc le titre est incrusté dans
l'image sans passe d'encodage supplémentaire — mesuré à **+3 % de CPU** et
**+0,5 % de bande passante**.

Le concat demuxer ne transporte aucune métadonnée par fichier : ffmpeg ne sait
pas quel film il joue. La synchronisation passe donc par un fichier `sendcmd`
généré en même temps que la liste concat (`buildOverlayCommands()` dans
`src/overlay.ts`), avec une commande `drawtext reinit` par film, horodatée sur
la timeline du process. L'horloge est une expression `%{eif}` réévaluée à chaque
frame : aucun I/O, aucun couplage à l'horloge système, et elle repart de zéro à
chaque film.

Seuls **3 passages** de playlist sont couverts (et non les 50 de la liste
concat) : `sendcmd` garde chaque commande en mémoire, ~14 Ko de RSS par cue —
mesuré +267 Mo pour 50 passages contre +20 Mo pour 3. Trois passages couvrent
~93 jours d'uptime continu, et le fichier est régénéré à chaque respawn.

Format aligné sur le statut du bot Discord : `Titre (Année) — 1:23:45 / 2:06:00`.

Pièges de l'échappement (trois niveaux : sendcmd → options du filtre →
expansion drawtext) :
- `:` doit être écrit `\:` (les titres en contiennent)
- `%` doit être doublé (`%%`)
- `sendcmd` n'accepte qu'un seul `key=value` par commande et coupe aux espaces :
  pour réinitialiser plusieurs options, quoter **tout** l'argument
  (`reinit 'text=…:fontsize=38'`)
- la police (`fonts-dejavu-core`) est installée explicitement dans le Dockerfile

`tests/media/cinema-overlay.test.mjs` fige le format des commandes.

Vérifie que ça marche depuis ton navigateur :
```
https://${STORAGE_SUBDOMAIN}.${DOMAIN}/cinema-live/live.m3u8
```
Tu dois pouvoir le lire dans VLC, mpv, Safari, ou un player HLS.

## 2. Client Linux (headless, recommandé)

### Setup en une commande

```bash
./scripts/cinema-cam-install.sh
```

Le script crée deux services systemd :
- **`cinema-cam-module.service`** (system, oneshot) — charge `v4l2loopback` au boot, le décharge au stop
- **`cinema-cam.service`** (user) — crée un null-sink PipeWire/Pulse (audio) + lance `ffmpeg` qui pompe le HLS dans `/dev/video10` (vidéo) et le sink (audio)

Variables surchargeables :
```bash
VIDEO_NR=10 \
CARD_LABEL="Zone Club Cinéma" \
HLS_URL=https://${STORAGE_SUBDOMAIN}.${DOMAIN}/cinema-live/live.m3u8 \
SCALE=1280:720 \
./scripts/cinema-cam-install.sh
```

### Vérification + logs

```bash
systemctl status cinema-cam-module.service   # le module
systemctl --user status cinema-cam.service   # ffmpeg + sink audio
journalctl --user -u cinema-cam.service -f
```

### Dans Discord

1. **User Settings → Voice & Video** :
   - **Camera** = `Zone Club Cinéma`
   - **Input Device** = `Monitor of Zone Club Cinéma` (le micro virtuel branché sur le sink)
2. Rejoins le voice channel
3. Bouton vidéo → **Share Camera**

> Le bot Discord parle dans le voice avec son "micro" qui est en fait l'audio du film. Si tu veux parler par-dessus, faut switcher l'Input Device sur ton vrai micro temporairement (Discord ne mixe pas deux inputs).

### Désinstall

```bash
systemctl --user disable --now cinema-cam.service
sudo systemctl disable --now cinema-cam-module.service
rm $HOME/.config/systemd/user/cinema-cam.service
sudo rm /etc/systemd/system/cinema-cam-module.service /usr/local/bin/cinema-cam.sh
```

## 3. Client macOS

Apple a verrouillé l'écosystème caméras virtuelles depuis macOS 12.3, donc OBS reste le chemin le plus simple.

### Installation

```bash
brew install --cask obs
```

### Configuration OBS

1. Ouvre OBS
2. **Sources → +  → Media Source**
3. Décoche **Local File**
4. Dans **Input** colle l'URL HLS
5. Coche **Restart playback when source becomes active**
6. Coche **Use hardware decoding when available**
7. **OK**

### Lancement

1. Menu OBS → **Tools → Start Virtual Camera**
2. OBS peut être minimisé, la cam tourne en arrière-plan

### Dans Discord

1. **Settings → Voice & Video → Camera** → choisis `OBS Virtual Camera`
2. Rejoins le voice channel
3. Bouton vidéo → **Share Camera**

## 4. Client Raspberry Pi (alternative headless)

Pareil que Linux x86 — `v4l2loopback` marche en ARM. Tu peux dédier un Pi à ce job, qui run en permanence le script et expose la caméra virtuelle. Discord en revanche n'a pas de client natif ARM Linux, donc tu ouvres Discord dans Chromium qui voit la `/dev/video10`.

```bash
sudo apt install -y v4l2loopback-dkms ffmpeg chromium-browser
# Puis suit les étapes Linux
```

## Troubleshooting

**Le flux HLS répond 404**
- Vérifie que le service `cinema-stream` tourne : `npm run cinema:logs`
- Vérifie qu'il a fini son ffprobe initial et que ffmpeg a démarré (cherche `[ffmpeg] starting at film`)
- Vérifie que `lighttpd.conf` contient bien les mime types `.m3u8` et `.ts` (devrait déjà être le cas)

**ffmpeg côté client lit le HLS mais bloque sur `Cannot find ext`**
- Augmente le buffer : `-rw_timeout 30000000 -reconnect 1 -reconnect_streamed 1 -reconnect_delay_max 5`

**Discord voit la caméra noire**
- ffmpeg doit avoir été lancé avant de cliquer sur Share Camera
- Sur Linux : vérifie que `/dev/video10` existe et a les bonnes permissions (`ls -la /dev/video10`)

**Pas assez d'upload pour Discord**
- Discord exige ~3-4 Mbps en upload pour 720p30. Vérifie ton upload (https://fast.com).
- Tu peux baisser la qualité du flux en ajustant les params ffmpeg côté serveur (preset plus rapide, bitrate plus bas)
