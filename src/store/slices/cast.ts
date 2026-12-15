import type { StateCreator } from 'zustand'
import api from '../../api'
import type { VideoClubState } from '../index'
import { castOwnsFilm, initialCastState } from '../../cast/cast-machine'
import type { CastEvent, CastState } from '../../cast/cast-machine'
import { castSubtitleScale, readableSubtitleSize } from '../../cast/cast-labels'
import type { CastSubtitleSize } from '../../cast/cast-labels'
import { castMediaRequest, rentalGoneFilm, settle } from '../../cast/cast-wire'
import { planReload, planVersionChange, subtitleSwitchVerdict, versionPressGate } from '../../cast/remote-keys'
import { getCastState, initCast, sendCast, setCastSubtitle, setCastSubtitleScale, subscribeCast } from '../../cast/cast-service'
import { holdBackGuards } from '../../hooks/useBackGuard'
import type { CastPorts } from '../../cast/cast-service'
import { buildCastSubtitleTracks } from '../../utils/cast-subtitles'
import { filmChoiceIn, resolvedVersion } from '../../utils/version-choice'
import type { VersionChoice } from '../../utils/version-choice'
import { versionDecisionFor } from './version'

// Tranche « Cast » du magasin (docs/superpowers/specs/2026-11-18-cast-refonte-design.md, § 5.3) : le SEUL endroit
// de l'application qui parle au service (src/cast/cast-service.ts). Elle publie son état, lui branche l'API et le
// magasin (les ports), et traduit les gestes du visiteur en événements de la machine. Les composants lisent `cast`
// et demandent par les actions ci-dessous ; aucun n'écrit l'état du Cast.

export interface CastSlice {
  /** Ce que fait le Cast, tel que la machine le dit. Jamais persisté : il porte l'adresse du film et des drapeaux passagers. */
  cast: CastState
  /** Le film dont le Cast court peut-être encore, pour la page rechargée. Persisté ; écrit par le service (REMEMBER_FILM). */
  lastCastFilmId: number | null
  /** La taille des sous-titres sur la télé, retenue sur l'appareil. Persistée ; chaque chargement du Cast la porte. */
  castSubtitleSize: CastSubtitleSize
  /** Démarre le service du Cast (SDK chargé et initialisé une fois) et s'y abonne. Idempotent : à appeler à l'entrée. */
  startCast: () => void
  /**
   * « Regarder sur TV ». À appeler DIRECTEMENT dans le gestionnaire de l'appui : le sélecteur d'appareils exige son
   * activation, aucune attente ne doit précéder l'envoi. Sans source, un message `no_source` et rien d'autre.
   * `startAt` : celui de l'appelant (le lecteur le calcule par swapResumeTime sur la durée de sa vidéo) ; par défaut
   * (« Sur ma télé » de la borne) la position de la location, quel que soit le pourcentage, par la même règle mais sans
   * durée de fichier connue ici — une position dans les 10 dernières secondes est donc reprise telle quelle (castStartAt,
   * cast-wire). `version` : celle que
   * l'appelant a décidée (le lecteur, le panneau de la borne) ; sans elle, la décision unique pour ce film
   * (`versionDecisionFor`, spec 2026-11-19, § 4.4) — jamais une piste choisie ici.
   */
  castFilm: (filmId: number, opts?: { version?: VersionChoice; startAt?: number }) => void
  castToggle: () => void
  castVolume: (level: number) => void
  /** « Arrêter » de l'écran verrouillé : la TV s'arrête, la séance se termine, le film reprend en pause ici. */
  castStop: () => void
  /**
   * STOP de la télécommande, en arrêt de magnétoscope (décision de Rusmir du 15/12) : la télé arrête le film et revient à
   * son accueil, la séance Cast reste ouverte et la télécommande aussi, la position est gardée.
   */
  castHalt: () => void
  /**
   * PLAY à l'arrêt : la télé recharge le film arrêté, dans la version retenue, à la position gardée (le chemin d'un
   * changement de version). Faux quand rien ne part (la télé n'est pas à l'arrêt, attend un accusé, pas de source).
   */
  castReplay: () => boolean
  /** « Continuer sur ce téléphone » : la TV s'arrête, `takeCastResume` donne où reprendre. */
  castToPhone: () => void
  /** « Réessayer » de la liaison perdue. */
  castRetry: () => void
  castCancel: () => void
  /** Ferme le message du Cast ; film terminé : rembobiné ou éjecté, la puce disparaît. */
  castDismiss: () => void
  /**
   * Change la version jouée sur la télé (touches VF, VO, ST FR, ST EN). Le choix du film est retenu d'abord. Même piste
   * audio : les sous-titres seuls changent, sans coupure ; si la télé les refuse ensuite, le choix revient à l'ancien et
   * le rappel de refus est appelé (jamais pour un choix qu'un appui plus récent a déjà remplacé). Autre piste : la télé
   * recharge l'autre fichier à la même seconde, et revient à l'ancienne version s'il ne se lance pas (le choix du film
   * revient avec elle, le message `version_failed` le dit). Rend vrai quand l'appui est pris en compte (envoyé, ou choix
   * retenu hors télé), faux quand il est ignoré (télé occupée, rien à changer).
   */
  castVersion: (filmId: number, next: VersionChoice, onRefused?: () => void) => boolean
  /** Défilement par sauts : 1 avance, -1 recule. */
  castScan: (direction: 1 | -1) => void
  /** Retour au début du film. */
  castRestart: () => void
  /** Coupe le son de la télé, ou le rend. */
  castMute: () => void
  /**
   * Retient la taille des sous-titres (toujours), puis l'applique à la télé si elle a un média. Rend le verdict de la
   * télé (vrai quand elle a accusé réception), ou vrai quand elle n'a pas de média : la taille partira au chargement.
   */
  setCastSubtitleSize: (size: CastSubtitleSize) => Promise<boolean>
  /**
   * La reprise locale de `filmId` demandée par le Cast (arrêt, « Continuer sur ce téléphone »), prise une seule fois.
   * `position` null : inconnue, le lecteur reprend à celle de la location. `play` : lancer la lecture (sinon en pause).
   */
  takeCastResume: (filmId: number) => { position: number | null; play: boolean } | null
  /** Le compte se déconnecte : la location du film qui est sur la TV disparaît avec lui. Appelé par `logout`. */
  castLoggedOut: () => void
  /**
   * Le lecteur de `filmId` se ferme : le message du Cast qu'il montrait et la reprise de ce film qu'il n'a pas prise
   * partent avec lui (« Location terminée » excepté : la borne le montre lecteur fermé). Appelé par `closePlayer`.
   */
  castPlayerClosed: (filmId: number) => void
  /**
   * Le lecteur s'est trouvé ouvert sur `filmId` sans location (échue pendant le film, prévisualisation adoptée) : si la
   * TV a ce film, elle s'arrête et « Location terminée » reste. La machine en juge (elle ignore un autre film).
   */
  castRentalGone: (filmId: number) => void
}

/** Titre du film pour la TV : catalogue chargé, prévisualisation /admin, sinon l'historique (borne : rayons non chargés). */
function titleOf(s: VideoClubState, filmId: number): string | null {
  if (s.previewFilm?.id === filmId) return s.previewFilm.title
  const film = Object.values(s.films).flat().find((f) => f.id === filmId)
  return film?.title ?? s.rentalHistory.find((h) => h.filmId === filmId)?.title ?? null
}

/** Les ports du service : l'API, le magasin, la mémoire du film. Chacun se règle (voir `settle`). */
function createPorts(get: () => VideoClubState, set: (patch: Partial<VideoClubState>) => void): CastPorts {
  return {
    serverOpen: (filmId, position, duration) =>
      settle(() => api.castSessions.create(filmId, position, duration ?? undefined), null),
    serverReport: (filmId, position, duration) =>
      settle(async () => {
        // La séance de Cast ET la progression de la location : lecteur fermé, c'est le service qui les tient.
        const jobs: Promise<unknown>[] = [api.castSessions.updatePosition(filmId, position, duration ?? undefined)]
        if (duration !== null && duration > 0) {
          jobs.push(get().updateRentalProgress(filmId, Math.min(100, Math.round((position / duration) * 100)), position))
        }
        await Promise.allSettled(jobs)
      }, null),
    serverClose: (filmId, position, finished) =>
      settle(async () => {
        await api.castSessions.end(filmId, { position: position ?? undefined, finished })
        // Un film fini côté serveur passe la location à 100 % : le magasin la relit. Jamais par fetchMe, qui dirait le
        // visiteur déconnecté sur une simple panne réseau, au moment où le réseau est le plus fragile.
        await get().refreshRentals()
      }, null),
    readRental: async (filmId) => {
      const read = await settle(async () => {
        // Une panne, ou un compte déconnecté, rejette : on ne sait pas si la location existe encore, et conclure
        // « disparue » arrêterait la TV sur une panne réseau.
        await get().refreshRentals()
        const rental = get().rentals.find((r) => r.filmId === filmId)
        return { exists: rental !== undefined, watchProgress: rental?.watchProgress ?? 0, watchPosition: rental?.watchPosition ?? 0 }
      }, null)
      // Se règle par un rejet, pas par un faux « n'existe pas » : le service ignore un port qui rejette, et la
      // machine garde ce qu'elle sait (un « Location terminée » à tort vaudrait pire qu'une lecture manquée).
      if (read === null) throw new Error('location illisible')
      return read
    },
    remember: (filmId) => set({ lastCastFilmId: filmId }),
    remembered: () => get().lastCastFilmId,
  }
}

export const createCastSlice: StateCreator<VideoClubState, [['zustand/persist', unknown]], [], CastSlice> = (set, get, store) => {
  /** Le service est démarré et branché : une seule fois pour la page (ses écouteurs vivent autant qu'elle). */
  let started = false
  /**
   * « Pas de source » est la tranche qui le dit, le service ne le connaît pas : sans cela le prochain état du
   * service (une position, chaque seconde) l'effacerait. Repasse derrière tout message du service.
   */
  let noSource: CastState['notice'] = null

  /** Par film, la version gardée au moment où un changement d'autre piste est parti : celle d'avant. */
  const kept = new Map<number, VersionChoice>()

  const shown = (service: CastState): CastState => {
    if (service.notice) noSource = null
    return noSource ? { ...service, notice: noSource } : service
  }

  /** Publie l'état du service : les composants le lisent (`castView`, `castOwnsFilm`), aucun ne l'écrit. */
  const publish = (service: CastState): void => {
    // Le changement de version n'a pas pris et l'ancienne a repris : le choix du film revient à la version gardée.
    const failed = service.notice?.code === 'version_failed' ? service.notice.filmId : null
    if (failed !== null && kept.has(failed)) {
      get().chooseFilmVersion(failed, kept.get(failed) as VersionChoice)
      kept.delete(failed)
    }
    // Sélecteur d'appareils ouvert : aucune garde du geste retour ne touche à l'historique (Chrome le refermerait).
    holdBackGuards(service.phase === 'choosing')
    set({ cast: shown(service) })
  }

  /** Un geste du visiteur → un événement de la machine. Le service est démarré d'abord (idempotent). */
  const ask = (event: CastEvent): void => {
    get().startCast()
    sendCast(event)
  }

  return {
    cast: initialCastState,
    lastCastFilmId: null,
    castSubtitleSize: 'normal',

    startCast: () => {
      if (started) return
      started = true
      initCast(createPorts(get, set))
      publish(getCastState())
      subscribeCast(publish)
      // Une location qui disparaît pendant un Cast (échéance, retour) arrête la TV. Seulement celle qui ÉTAIT là : la
      // liste est vide avant la première réponse du serveur (voir rentalGoneFilm).
      store.subscribe((next, prev) => {
        if (next.rentals === prev.rentals) return
        const service = getCastState()
        const gone = rentalGoneFilm({ owned: castOwnsFilm(service), tracked: service.tracked, before: prev.rentals, after: next.rentals })
        if (gone !== null) sendCast({ type: 'RENTAL_GONE', filmId: gone })
      })
    },

    castFilm: (filmId, opts) => {
      get().startCast()
      const s = get()
      const rental = s.getRental(filmId)
      // La version jouée sur la TV : la même décision que partout ; sans version lisible, rien à envoyer.
      const version = opts?.version ?? resolvedVersion(versionDecisionFor(s, filmId))
      const media = version && castMediaRequest({
        rental,
        audio: version.audio,
        title: titleOf(s, filmId),
        startAt: opts?.startAt,
        subtitles: buildCastSubtitleTracks(rental?.streamingUrls),
        subtitle: version.subtitle,
        subtitleScale: castSubtitleScale(readableSubtitleSize(s.castSubtitleSize)),
      })
      if (!media) {
        noSource = { code: 'no_source', filmId, deviceName: null }
        set({ cast: shown(getCastState()) })
        return
      }
      noSource = null
      // Une prévisualisation /admin n'a pas de location : le service ne l'annonce pas au serveur.
      sendCast({ type: 'REQUEST_CAST', filmId, tracked: s.previewRental?.filmId !== filmId, media })
    },

    castToggle: () => ask({ type: 'COMMAND', command: { kind: 'toggle' } }),
    castVolume: (level) => ask({ type: 'COMMAND', command: { kind: 'volume', level } }),
    castStop: () => ask({ type: 'USER_STOP' }),
    castHalt: () => ask({ type: 'USER_HALT' }),
    castToPhone: () => ask({ type: 'USER_TO_PHONE' }),
    castRetry: () => ask({ type: 'USER_RETRY' }),
    castCancel: () => ask({ type: 'USER_CANCEL' }),
    castDismiss: () => {
      // Le message affiché est celui de la tranche : le fermer ne touche pas à un film terminé que la machine garde.
      if (noSource) {
        noSource = null
        set({ cast: getCastState() })
        return
      }
      ask({ type: 'USER_DISMISS' })
    },

    castVersion: (filmId, next, onRefused) => {
      get().startCast()
      const s = get()
      const service = getCastState()
      const current = resolvedVersion(versionDecisionFor(s, filmId))
      // À l'arrêt (STOP), le choix est retenu sans rien charger : PLAY rechargera cette version (castReplay).
      const gate = versionPressGate({ phase: service.phase, serviceFilmId: service.filmId, filmId, busy: service.busy, halted: service.halted })
      // La télé tient ce film sans pouvoir répondre : la machine ignorerait la demande, le choix ne bouge donc pas non plus.
      if (gate === 'ignore') return false
      if (gate === 'retain') {
        s.chooseFilmVersion(filmId, next)
        return true
      }
      const rental = s.getRental(filmId)
      const plan = planVersionChange({
        rental,
        title: titleOf(s, filmId),
        position: service.position,
        current,
        next,
        subtitles: buildCastSubtitleTracks(rental?.streamingUrls),
        scale: castSubtitleScale(readableSubtitleSize(s.castSubtitleSize)),
      })
      if (plan.kind === 'none' || current === null) return false
      s.chooseFilmVersion(filmId, next)
      if (plan.kind === 'subtitles') {
        void setCastSubtitle(plan.trackId).then((ok) => {
          // Un appui plus récent a pu changer le choix : on ne rend l'ancien, et on ne le dit, que si c'est encore le nôtre.
          if (subtitleSwitchVerdict({ ok, asked: next, chosen: filmChoiceIn(get().filmVersions, filmId) }) !== 'refused') return
          get().chooseFilmVersion(filmId, current)
          onRefused?.()
        })
        return true
      }
      // AVANT l'envoi : la machine traite un échec de chargement synchrone dans la même pile, `publish` doit déjà le savoir.
      kept.set(filmId, current)
      sendCast({ type: 'REQUEST_VERSION', filmId, media: plan.media, fallback: plan.fallback, labels: plan.labels })
      return true
    },
    castReplay: () => {
      get().startCast()
      const s = get()
      const service = getCastState()
      const filmId = service.filmId
      if (filmId === null) return false
      const rental = s.getRental(filmId)
      const plan = planReload({
        phase: service.phase,
        halted: service.halted,
        busy: service.busy,
        rental,
        title: titleOf(s, filmId),
        position: service.position,
        version: resolvedVersion(versionDecisionFor(s, filmId)),
        subtitles: buildCastSubtitleTracks(rental?.streamingUrls),
        scale: castSubtitleScale(readableSubtitleSize(s.castSubtitleSize)),
      })
      if (plan === null) return false
      sendCast({ type: 'REQUEST_RELOAD', filmId, media: plan.media, label: plan.label })
      return true
    },
    castScan: (direction) => ask({ type: 'SCAN', direction, at: Date.now() }),
    castRestart: () => ask({ type: 'COMMAND', command: { kind: 'restart' } }),
    castMute: () => ask({ type: 'COMMAND', command: { kind: 'mute', on: !get().cast.muted } }),

    setCastSubtitleSize: (size) => {
      set({ castSubtitleSize: size })
      // Une télé qui joue : la taille part tout de suite. Sinon (rien sur la télé, ou film arrêté par STOP) elle partira au
      // prochain chargement (castFilm, castReplay).
      const service = getCastState()
      if (service.phase !== 'remote' || service.halted) return Promise.resolve(true)
      return setCastSubtitleScale(castSubtitleScale(readableSubtitleSize(size)))
    },

    takeCastResume: (filmId) => {
      const resume = get().cast.resume
      if (!resume || resume.filmId !== filmId) return null
      sendCast({ type: 'RESUME_TAKEN' })
      return { position: resume.position, play: resume.play }
    },

    castLoggedOut: () => {
      const service = getCastState()
      const owned = castOwnsFilm(service)
      // Pas RENTAL_GONE : la location continue, seul ce téléphone la lâche (« Vous êtes déconnecté », recette du 25/11).
      if (owned !== null && service.tracked) sendCast({ type: 'LOGGED_OUT', filmId: owned })
    },

    castPlayerClosed: (filmId) => {
      // « Pas de source » est le message de la tranche (la machine ne le connaît pas) : il part de la même façon.
      const dropNoSource = noSource !== null && (noSource.filmId === filmId || noSource.filmId === null)
      if (dropNoSource) noSource = null
      sendCast({ type: 'PLAYER_CLOSED', filmId })
      if (dropNoSource) set({ cast: shown(getCastState()) })
    },

    castRentalGone: (filmId) => ask({ type: 'RENTAL_GONE', filmId }),
  }
}
