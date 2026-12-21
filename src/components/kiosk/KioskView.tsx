import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type MouseEvent, type RefObject } from 'react';
import { useStore, useCredits } from '../../store';
import { useBackGuard } from '../../hooks/useBackGuard';
import { parseServerDate } from '../../utils/server-date';
import type { FilmFiles } from '../../utils/video-source';
import api from '../../api';
import type { Film } from '../../types';
import { castOwnsFilm, castView } from '../../cast/cast-machine';
import { versionDecisionFor } from '../../store/slices/version';
import { NO_PLAYABLE_VERSION, resolvedVersion, versionOffer, versionRows, type VersionChoice } from '../../utils/version-choice';
import { KioskAction, type KioskFilmDetail } from './KioskAction';
import { KioskAuth } from './KioskAuth';
import { KioskBrowse } from './KioskBrowse';
import { KioskCastBar } from './KioskCastBar';
import { KioskDetail } from './KioskDetail';
import { KioskReady, KioskWaiting } from './KioskDistribution';
import { KioskDistributionFilm, type KioskDistributionFilmHandle } from './KioskDistributionFilm';
import { decorStyle, screenClip, screenTransform, stageFor, transformCss, yearOf, type DistributionVariant, type Rect, type Suivi } from './kiosk-distribution-logic';
import { useDistributionFilm } from './useDistributionFilm';
import distributionData from '../../data/kiosk-distribution.json';
import { KioskAccount } from './KioskAccount';
import { useKioskReturn, useReturnPrompt } from './useKioskReturn';
import { useHandsGate } from './useHandsGate';
import { useReturnFilm } from './useReturnFilm';
import { deviceHasReturnFilm, returnVariantFor } from './kiosk-hands-logic';
import retourData from '../../data/kiosk-retour.json';
import { useKioskRewind } from './useKioskRewind';
import { KioskReview } from './KioskReview';
import { KioskCreditHelp } from './KioskCreditHelp';
import type { CreditHelpRequest } from './kiosk-quiz-logic';
import { KioskNotice, type KioskNoticeSpec } from './KioskNotice';
import { KioskOrder } from './KioskOrder';
import { useOpenFilmById } from './useOpenFilmById';
import { useWatchlist } from './useWatchlist';
import { KioskWatchStar } from './KioskWatchStar';
import { KioskSearch } from './KioskSearch';
import { KioskWelcome } from './KioskWelcome';
import {
  allFilms,
  catalogState,
  createPendingAction,
  creditsLabel,
  creditsLine,
  filmsForTab,
  firstNonEmptyTab,
  KIOSK_RENT_TIMEOUT_MS,
  hidesKioskInLandscape,
  kioskBackAction,
  lcdDevicePixel,
  lcdPitchInDevicePixels,
  phoneLayout,
  phoneLayoutVars,
  QUIT_CONFIRM,
  readyLaunchStep,
  readyVersionRow,
  castEndNotice,
  rentalOverStep,
  watchEntry,
  type DetailTab,
  type KioskTab,
} from './kiosk-logic';
import { followView, viewingAngle, viewingAngleRuns, eyeOnResume, type EyeDirection } from './viewing-angle';
import states from './KioskStates.module.css';
import { useFilmTap, useLiftHold, useRentalEnd, useWaitingBonus } from './kiosk-hooks';
import { myReservationFrom } from './kiosk-reservation-logic';
import { useArrivalNotices } from './useArrivalNotices';
import styles from './KioskView.module.css';

// La vidéo de distribution, écrite par tools/devanture-borne/distribution_sorties.py, et ce qui l'accompagne
// (distribution_planches.py) : où sont la K7 et l'écran à chaque image, et les deux planches.
const MOBILE_DISTRIBUTION: DistributionVariant = {
  film: distributionData.film,
  suivi: '/kiosk-distribution-suivi.json',
  caches: '/kiosk-distribution-caches.webp',
  ombres: '/kiosk-distribution-ombres.webp',
};
// Le PC a son film (Rusmir, 23/11/2026) : la borne modélisée dans la rue, vue comme à la fin du film d'approche, écran
// en 2:3 — et son décor, la première image de ce film, gardé derrière l'écran. Absent des données : le PC prend le film
// du téléphone, sans décor.
/** Images par seconde des deux vidéos de distribution (distribution_sorties.py, distribution_pc_sorties.py). */
const DISTRIBUTION_FPS = 24;
const PC_DISTRIBUTION: DistributionVariant | null = (distributionData as unknown as { pc?: DistributionVariant }).pc ?? null;     // (le JSON type l'écran en number[], pas en boîte de quatre)

// Borne de location : seconde façon de louer, sans aucun rendu 3D. Cette coque porte le corps
// de la borne (métal, enseigne, fente, vitrines), son écran, la barre du haut et les messages ;
// le parcours des films vit dans KioskBrowse.

/**
 * Vrai une image après le montage. La garde du geste retour ne doit pas être posée dès le
 * montage : en dev, StrictMode rejoue les effets de montage (pose, retrait, pose), et le retrait
 * de l'entrée d'historique étant asynchrone, il retombe une entrée trop loin — « quitter »
 * faisait alors sortir du site. Posée sur un changement d'état, la garde n'est installée qu'une fois.
 */
function useArmedAfterMount(): boolean {
  const [armed, setArmed] = useState(false);
  useEffect(() => {
    const id = requestAnimationFrame(() => setArmed(true));
    return () => cancelAnimationFrame(id);
  }, []);
  return armed;
}

/** Téléphone tenu en paysage ? Lu sur l'ÉCRAN, pas sur la fenêtre (le clavier virtuel la rétrécit). */
function readPhoneLandscape(): boolean {
  if (typeof window === 'undefined') return false;
  const type = window.screen?.orientation?.type;
  return hidesKioskInLandscape({
    coarsePointer: window.matchMedia('(pointer: coarse)').matches,
    landscape: type ? type.startsWith('landscape') : window.matchMedia('(orientation: landscape)').matches,
    shortSide: Math.min(window.screen.width, window.screen.height),
  });
}

function usePhoneLandscape(): boolean {
  const [value, setValue] = useState(readPhoneLandscape);
  useEffect(() => {
    const update = () => setValue(readPhoneLandscape());
    const orientation = window.screen?.orientation;
    window.addEventListener('resize', update);
    orientation?.addEventListener?.('change', update);
    return () => {
      window.removeEventListener('resize', update);
      orientation?.removeEventListener?.('change', update);
    };
  }, []);
  return value;
}

/**
 * Densité de l'écran sur lequel la fenêtre se trouve. La grille de la dalle s'y cale ; elle est
 * suivie quand elle change — zoom du navigateur, ou fenêtre glissée d'un écran dense vers un
 * écran qui ne l'est pas (ce cas ne déclenche pas toujours `resize`, d'où la requête média).
 */
function useScreenDensity(): number | undefined {
  const [ratio, setRatio] = useState(() => (typeof window === 'undefined' ? undefined : window.devicePixelRatio));
  useEffect(() => {
    let query: MediaQueryList | null = null;
    const watch = () => {
      query?.removeEventListener('change', onChange);
      query = window.matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`);
      query.addEventListener('change', onChange);
    };
    function onChange() {
      setRatio(window.devicePixelRatio);
      watch();
    }
    watch();
    window.addEventListener('resize', onChange);
    return () => {
      window.removeEventListener('resize', onChange);
      query?.removeEventListener('change', onChange);
    };
  }, []);
  return ratio;
}

/** Même requête que la feuille de style : l'écran 2:3 du PC garde sa mise en page fixe. */
const PC_QUERY = '(min-width: 769px) and (pointer: fine)';

function useIsPc(): boolean {
  const [isPc, setIsPc] = useState(() => typeof window !== 'undefined' && window.matchMedia(PC_QUERY).matches);
  useEffect(() => {
    const query = window.matchMedia(PC_QUERY);
    const update = () => setIsPc(query.matches);
    query.addEventListener('change', update);
    return () => query.removeEventListener('change', update);
  }, []);
  return isPc;
}

/**
 * Sur un téléphone, la mise en page de l'écran de la borne dépend de sa taille réelle : chaque
 * commande garde une hauteur minimale en pixels, la place qui reste va au résumé et aux jaquettes
 * (phoneLayout). Mesurée sur l'écran de la borne lui-même, à chaque changement de taille. `castBar` :
 * la barre du Cast est montrée, sa place est réservée au-dessus de la bande.
 */
function usePhoneLayoutVars(screen: RefObject<HTMLDivElement | null>, castBar: boolean): CSSProperties | undefined {
  const [pxPerCqw, setPxPerCqw] = useState<number | null>(null);
  const [isPc, setIsPc] = useState(() => typeof window !== 'undefined' && window.matchMedia(PC_QUERY).matches);
  useLayoutEffect(() => {
    const el = screen.current;
    if (!el) return;
    const observer = new ResizeObserver((entries) => {
      const width = entries[0]?.contentRect.width;
      if (width) setPxPerCqw(width / 100);
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [screen]);
  useEffect(() => {
    const query = window.matchMedia(PC_QUERY);
    const update = () => setIsPc(query.matches);
    query.addEventListener('change', update);
    return () => query.removeEventListener('change', update);
  }, []);
  return useMemo(() => (isPc || !pxPerCqw ? undefined : (phoneLayoutVars(phoneLayout(pxPerCqw, castBar)) as CSSProperties)), [isPc, pxPerCqw, castBar]);
}

/**
 * L'angle de vue d'une dalle TN, d'après l'orientation du téléphone (followView, puis viewingAngle) : vue d'en
 * dessus l'image se délave, vue d'en dessous elle s'assombrit, de côté sa teinte glisse, et le
 * reflet glisse sur la vitre. Écrit en variables CSS sur l'écran de la borne, à chaque image, sans
 * passer par React. Rien sur un appareil sans capteur (PC), ni sur iPhone, qui exigerait une
 * autorisation, ni pour qui a demandé moins de mouvement, ni tant que le lecteur ou la borne cachée
 * couvre l'écran (viewingAngleRuns : écouteur retiré, aucune image demandée). À chaque reprise l'effet repart
 * de la vue courante (eyeOnResume : première mesure = écart nul), sans saut.
 */
function useViewingAngle(screen: RefObject<HTMLDivElement | null>, covered: { playerOpen: boolean; hidden: boolean }) {
  const { playerOpen, hidden } = covered;
  useEffect(() => {
    const el = screen.current;
    const hasSensor = typeof window.DeviceOrientationEvent !== 'undefined';
    const reducedMotion = hasSensor && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (!el || !viewingAngleRuns({ playerOpen, hidden, reducedMotion, hasSensor })) return;
    let eye: EyeDirection | null = eyeOnResume();
    let last = 0;
    let frame = 0;
    let sample: { alpha: number | null; beta: number; gamma: number } | null = null;
    const apply = () => {
      frame = 0;
      if (!sample) return;
      const now = performance.now();
      const dt = last ? now - last : 0;
      last = now;
      const view = followView(eye, sample.alpha, sample.beta, sample.gamma, dt);
      eye = view.eye;
      const a = viewingAngle(view.dBeta, view.dGamma);
      el.style.setProperty('--k-view-wash', a.washOut.toFixed(3));
      el.style.setProperty('--k-view-dark', a.darken.toFixed(3));
      el.style.setProperty('--k-view-warm', a.warm.toFixed(3));
      el.style.setProperty('--k-view-cool', a.cool.toFixed(3));
      el.style.setProperty('--k-reflect-x', a.reflectX.toFixed(3));
      el.style.setProperty('--k-reflect-y', a.reflectY.toFixed(3));
    };
    const onOrientation = (event: DeviceOrientationEvent) => {
      if (event.beta === null || event.gamma === null) return;
      sample = { alpha: event.alpha, beta: event.beta, gamma: event.gamma };
      if (!frame) frame = requestAnimationFrame(apply);
    };
    window.addEventListener('deviceorientation', onOrientation);
    return () => {
      window.removeEventListener('deviceorientation', onOrientation);
      cancelAnimationFrame(frame);
    };
  }, [screen, playerOpen, hidden]);
}

/**
 * Sur un téléphone, le paysage est réservé au film : à la place de la borne, une invitation à
 * redresser l'appareil. Elle garde une sortie, pour ne jamais laisser le visiteur sans issue.
 */
function KioskRotate({ onQuit }: { onQuit: () => void }) {
  return (
    <div className={states.rotate} role="status">
      <div className={states.rotatePhone} aria-hidden="true" />
      <p className={states.rotateTitle}>Tournez votre téléphone</p>
      <p className={states.rotateText}>La borne s&apos;utilise à la verticale. Le paysage est réservé aux films.</p>
      <button type="button" className={states.rotateQuit} onClick={onQuit}>
        Quitter la borne
      </button>
    </div>
  );
}

// Tranches de K7 des vitrines : teintes tirées d'une suite fixe, identiques d'un affichage à l'autre.
const SPINE_TINTS = ['#1e1e24', '#b3261e', '#1f4fa8', '#e0b12a', '#2f7d4f', '#6b2fa8', '#d8d4c8', '#c9571b', '#14141a', '#0f8a8a', '#2a2a33', '#8c1d4b'];
function spineTints(count: number, seed: number): string[] {
  return Array.from({ length: count }, (_, i) => {
    const r = Math.abs(Math.sin((i + 1) * 12.9898 + seed * 78.233) * 43758.5453) % 1;
    return SPINE_TINTS[Math.floor(r * SPINE_TINTS.length)];
  });
}
const SPINES_SIDE = spineTints(46, 1);
const SPINES_BELOW = spineTints(9, 0);

/** Où le visiteur a demandé le film depuis le panneau : ici, ou sur la télé (par AirPlay ou par le Cast). */
type ReadyTarget = 'here' | 'airplay' | 'cast';
/**
 * Ce que montre le panneau « Votre K7 est prête » : son contenu ; la liste des versions de ce film (dépliée ou non) ; ou
 * la question des sous-titres, avec la cible retenue pour lancer le film une fois la réponse donnée.
 */
type ReadySub = { view: 'panel' } | { view: 'versions'; expanded: boolean } | { view: 'question'; target: ReadyTarget };
const READY_PANEL: ReadySub = { view: 'panel' };

function Spines({ tints, className }: { tints: string[]; className: string }) {
  return (
    <div className={className} aria-hidden="true">
      {tints.map((tint, i) => (
        <i key={i} style={{ background: tint }} />
      ))}
    </div>
  );
}

export function KioskView() {
  const setScene = useStore((state) => state.setScene);
  const films = useStore((state) => state.films);
  const loadFilmsFromApi = useStore((state) => state.loadFilmsFromApi);
  const isAuthenticated = useStore((state) => state.isAuthenticated);
  const authUser = useStore((state) => state.authUser);
  const logout = useStore((state) => state.logout);
  const isPlayerOpen = useStore((state) => state.isPlayerOpen);
  const closePlayer = useStore((state) => state.closePlayer);
  const openPlayer = useStore((state) => state.openPlayer);
  const castFilm = useStore((state) => state.castFilm);
  const castDismiss = useStore((state) => state.castDismiss);
  const castNotice = useStore((state) => state.cast.notice);
  // Le film que la TV signale (elle le joue, ne répond plus, ou vient de le finir) : lecteur fermé, la barre du Cast
  // le montre au-dessus de la bande, à la place que phoneLayout lui réserve.
  const castFilmId = useStore((state) => castOwnsFilm(state.cast));
  const castBarFilm = isPlayerOpen ? null : castFilmId;
  // Le lecteur ne dessine rien sans location (voir « Location terminée » plus bas).
  const playerHasRental = useStore((state) => state.currentPlayingFilm !== null && state.getRental(state.currentPlayingFilm) !== undefined);
  const credits = useCredits();
  const waitingBonus = useWaitingBonus();
  const phoneLandscape = usePhoneLandscape();
  const density = useScreenDensity();
  const screenRef = useRef<HTMLDivElement>(null);
  const layoutVars = usePhoneLayoutVars(screenRef, castBarFilm !== null);
  useViewingAngle(screenRef, { playerOpen: isPlayerOpen, hidden: phoneLandscape });
  // Allumage du rétroéclairage à l'ouverture de la borne (.kWarm), une seule fois ; pas pour qui a
  // demandé moins de mouvement.
  const [warming, setWarming] = useState(() => typeof window !== 'undefined' && !window.matchMedia('(prefers-reduced-motion: reduce)').matches);

  // L'écran d'accueil (validé par Rusmir le 23/11/2026) : la borne s'ouvre dessus, comme une borne que personne n'a
  // encore touchée ; un appui ouvre le catalogue. Il ne revient pas tant que la borne reste montée.
  const [welcome, setWelcome] = useState(true);

  // 'order' : « Commander un film », ouvert depuis la recherche (livraison 2, tâche 4).
  const [mode, setMode] = useState<'browse' | 'search' | 'order'>('browse');
  const [selectedId, setSelectedId] = useState<number | null>(null);
  // Fiche détaillée du film affiché, ouverte d'un appui sur sa jaquette, et sa rubrique.
  const [detailOpen, setDetailOpen] = useState(false);
  const [detailTab, setDetailTab] = useState<DetailTab>('resume');
  const openDetail = useCallback(() => {
    setDetailTab('resume');
    setDetailOpen(true);
    // Un détail resté en échec est redemandé à l'ouverture de la fiche.
    setDetailRetry((n) => n + 1);
  }, []);
  const closeDetail = useCallback(() => setDetailOpen(false), []);
  // Un seul message à la fois dans l'écran.
  const [notice, setNotice] = useState<KioskNoticeSpec | null>(null);

  // ----- Distribution de la K7 (spec 2026-11-17) -----
  // « Veuillez patienter » pendant l'appel au serveur, puis le panneau « Votre K7 est prête ». Le même panneau, titré
  // « Où voulez-vous regarder ? » (`fresh` faux), pose la question à chaque reprise d'un film déjà loué.
  // `sub` : ce que montre le panneau ouvert (absent = son contenu) ; chaque ouverture repart sans.
  // Entre les deux, quand elle peut partir : la vidéo du robot (livraison 2, § 12 de la spec), phase « film ».
  const [distribution, setDistribution] = useState<{ phase: 'waiting' | 'film' | 'ready'; filmId: number; fresh: boolean; sub?: ReadySub } | null>(null);
  const readyOpen = distribution?.phase === 'ready';
  const readySub: ReadySub = distribution?.phase === 'ready' ? distribution.sub ?? READY_PANEL : READY_PANEL;
  /** Change ce que montre le panneau ; sans effet s'il s'est fermé entre-temps. */
  const setReadySub = useCallback((sub: ReadySub) => setDistribution((d) => (d?.phase === 'ready' ? { ...d, sub } : d)), []);
  // « Mon compte » (spec 2026-11-17-borne-mon-compte) : ouvert par « Compte » ou depuis le panneau d'après location.
  const [accountOpen, setAccountOpen] = useState(false);
  // La liste « Version préférée », ouverte depuis « Mon compte » à la place de son contenu.
  const [prefOpen, setPrefOpen] = useState(false);
  const [handsOpen, setHandsOpen] = useState(false);
  // La page « Administration », ouverte depuis « Mon compte » à la place de son contenu (comptes administrateurs).
  const [adminOpen, setAdminOpen] = useState(false);
  // Film dont la critique s'écrit (formulaire de la tâche 6 du plan « Mon compte »).
  const [reviewFilmId, setReviewFilmId] = useState<number | null>(null);
  // Le panneau « Crédits insuffisants » (spec 2026-12-11-borne-quiz-credits), ouvert par la fiche ou par « Mon compte ».
  const [creditHelp, setCreditHelp] = useState<CreditHelpRequest | null>(null);
  const onRenting = useCallback((filmId: number | null) => {
    setDistribution(filmId === null ? null : { phase: 'waiting', filmId, fresh: true });
  }, []);
  // La vidéo se télécharge dès que la confirmation de « LOUER » s'ouvre, et ne joue que si elle est prête à la réponse
  // du serveur : sinon (pas téléchargée, animations réduites) le panneau s'ouvre aussitôt. Elle finit toujours au
  // panneau — fin, appui, geste retour, lecture refusée ou en panne.
  const [filmWanted, setFilmWanted] = useState(false);
  // Le film dont la confirmation est ouverte : sa tranche est demandée tout de suite, pour être là avant la vidéo.
  const [filmCandidateId, setFilmCandidateId] = useState<number | null>(null);
  const wantFilm = useCallback((filmId: number) => {
    setFilmWanted(true);
    setFilmCandidateId(filmId);
  }, []);
  // Pendant la vidéo, deux choses suivent chaque image qu'elle présente, hors de React : la tranche du film sur la K7
  // (KioskDistributionFilm) et l'ÉCRAN — qui n'est pas filmé : c'est le vrai, celui-ci, déplacé et mis à l'échelle
  // dans la boîte de l'écran filmé. Le cadre de la vidéo est calé pour que cet écran ne bouge pas à la première image.
  const isPc = useIsPc();
  const variant = isPc && PC_DISTRIBUTION ? PC_DISTRIBUTION : MOBILE_DISTRIBUTION;
  const variantAssets = useMemo(() => ({ suivi: variant.suivi, caches: variant.caches, ombres: variant.ombres }), [variant]);
  const filmRatioRef = useRef(variant.film.largeur / variant.film.hauteur);
  useEffect(() => { filmRatioRef.current = variant.film.largeur / variant.film.hauteur; }, [variant]);
  // Le décor (PC) : s'il ne se charge pas, la borne dessinée reprend sa place.
  const [decorFailed, setDecorFailed] = useState(false);
  const [decorLoaded, setDecorLoaded] = useState(false);
  const decor = variant.decor && !decorFailed ? variant.decor : null;
  const filmLayerRef = useRef<KioskDistributionFilmHandle | null>(null);
  const filmGeometryRef = useRef<{ stage: Rect; screen: Rect; exact: boolean } | null>(null);
  const [filmStage, setFilmStage] = useState<Rect | null>(null);
  // Écran d'autres proportions que l'écran filmé (PC) : il est posé sans déformation sur un fond qui couvre l'écran filmé.
  const [filmLetterbox, setFilmLetterbox] = useState(false);
  const releaseScreen = useCallback(() => {
    filmGeometryRef.current = null;
    const screen = screenRef.current;
    if (!screen) return;
    screen.style.transform = '';
    screen.style.clipPath = '';
  }, []);
  // Commun aux deux films (distribution, retour) : chacun passe son calque.
  const placeFrame = useCallback((layer: KioskDistributionFilmHandle | null, index: number, suivi: Suivi) => {
    const screen = screenRef.current;
    const pas = suivi.pas[index];
    if (!screen || !pas) return;
    if (filmGeometryRef.current === null) {
      // Premier appel d'un lancement : l'écran est encore à sa place, on la relève et on cale le cadre dessus.
      const r = screen.getBoundingClientRect();
      const rect = { left: r.left, top: r.top, width: r.width, height: r.height };
      const { cadre: stage, exact } = stageFor(suivi.pas[0].e, rect, filmRatioRef.current, { width: window.innerWidth, height: window.innerHeight });
      filmGeometryRef.current = { stage, screen: rect, exact };
      setFilmStage(stage);
      setFilmLetterbox(!exact);
    }
    const { stage, screen: rect, exact } = filmGeometryRef.current;
    const t = screenTransform(pas.e, stage, rect, exact);
    screen.style.transform = transformCss(t);
    screen.style.clipPath = screenClip(t, stage, rect);
    layer?.place(index, suivi);
  }, []);
  const onFilmFrame = useCallback((index: number, suivi: Suivi) => placeFrame(filmLayerRef.current, index, suivi), [placeFrame]);
  // Le film du retour de la K7 (spec 2026-11-26, § 5) : la variante de l'appareil, comme la distribution — mêmes
  // proportions que son film de location (le cadre des deux se cale par filmRatioRef).
  // Le film est celui de la teinte de la main du visiteur ; sans teinte ou sans film pour elle, la K7 se rend sans film.
  const handTone = useStore((state) => state.handTone);
  const returnVariant = useMemo(() => returnVariantFor(retourData, handTone, isPc), [handTone, isPc]);
  const returnFilm = useReturnFilm({ variant: returnVariant, placeFrame, releaseScreen });
  const onFilmDone = useCallback(() => {
    // L'écran retrouve exactement sa place dans le même passage que le changement de phase.
    releaseScreen();
    setDistribution((d) => (d?.phase === 'film' ? { phase: 'ready', filmId: d.filmId, fresh: true } : d));
  }, [releaseScreen]);
  // La vidéo de la variante, en H.264 et en AV1 : le crochet ne télécharge que celle que le navigateur lit le mieux.
  const filmFiles = useMemo((): FilmFiles => ({
    src: variant.film.src, width: variant.film.largeur, height: variant.film.hauteur, av1: variant.film.av1,
    framerate: DISTRIBUTION_FPS, durationMs: variant.film.dureeMs,
  }), [variant]);
  const distributionFilm = useDistributionFilm({
    film: filmFiles,
    assets: variantAssets,
    durationMs: variant.film.dureeMs,
    load: filmWanted,
    onFrame: onFilmFrame,
    onDone: onFilmDone,
  });
  const onRented = useCallback(
    (filmId: number) => {
      const playing = distributionFilm.start();
      if (!playing) releaseScreen();
      setDistribution({ phase: playing ? 'film' : 'ready', filmId, fresh: true });
    },
    [distributionFilm, releaseScreen],
  );
  // Fenêtre redimensionnée ou téléphone tourné pendant la vidéo : le cadre ne vaut plus, on passe au panneau.
  const filmPlaying = distribution?.phase === 'film';
  // Un des deux films est à l'écran (distribution ou retour) : ce qui suit vaut pour l'un comme pour l'autre.
  const filmShowing = filmPlaying || returnFilm.playing;
  const skipShowing = returnFilm.playing ? returnFilm.player.skip : distributionFilm.skip;
  // L'écran reste au-dessus de la vidéo pendant son fondu de fin ; un appui la passe, hors double appui de « Louer ».
  const screenLifted = useLiftHold(filmShowing);
  const tapFilm = useFilmTap(filmPlaying, distributionFilm.skip);
  const tapReturn = useFilmTap(returnFilm.playing, returnFilm.player.skip);
  useEffect(() => {
    if (!filmShowing) return;
    window.addEventListener('resize', skipShowing);
    return () => window.removeEventListener('resize', skipShowing);
  }, [filmShowing, skipShowing]);
  // Téléphone ↔ PC en cours de vidéo (souris branchée sur une tablette) : le film n'est plus le bon, on passe au panneau.
  const skipFilmRef = useRef(skipShowing);
  useEffect(() => { skipFilmRef.current = skipShowing; }, [skipShowing]);
  useEffect(() => {
    skipFilmRef.current();
  }, [variant]);
  // Filet : quelle que soit la façon dont la phase « film » se termine, l'écran ne garde aucune transformation.
  useEffect(() => {
    if (!filmShowing) releaseScreen();
  }, [filmShowing, releaseScreen]);
  const closeReady = useCallback(() => setDistribution(null), []);

  // ----- La version du film du panneau (spec 2026-11-19-versions-et-erreurs-de-lecture, § 4.1, 4.3 a et 4.4) -----
  // La décision unique, celle du lecteur et du Cast. versionDecisionFor rend un objet neuf à chaque appel : jamais en
  // sélecteur du magasin. Elle est relue sur l'état du magasin quand l'une des trois valeurs qu'elle lit change (la
  // location du film, les choix par film, la version préférée), chacune suivie par un sélecteur à valeur stable.
  const readyFilmId = distribution?.phase === 'ready' ? distribution.filmId : null;
  const readyRental = useStore((state) => (readyFilmId === null ? undefined : state.getRental(readyFilmId)));
  const filmVersions = useStore((state) => state.filmVersions);
  const versionPref = useStore((state) => state.versionPref);
  const chooseFilmVersion = useStore((state) => state.chooseFilmVersion);
  const readyDecision = useMemo(
    () => (readyFilmId === null ? null : versionDecisionFor(useStore.getState(), readyFilmId)),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- lues par la décision sur l'état complet (voir plus haut)
    [readyFilmId, readyRental, filmVersions, versionPref],
  );
  const readyOffer = versionOffer(readyRental?.streamingUrls);
  // La liste ne montre que les versions du film (pas « Automatique », réglage du compte) ; la version courante cochée.
  const readyRows = readyDecision !== null && readySub.view === 'versions'
    ? versionRows({ offer: readyOffer, current: resolvedVersion(readyDecision), expanded: readySub.expanded, withAuto: false })
    : [];

  // ----- « Où voulez-vous regarder ? » (refonte du Cast, spec 2026-11-18, § 5.4) -----
  // Toute ouverture du lecteur par la borne en porte l'origine : son en-tête et sa télécommande ramènent ici.
  /** « REGARDER » d'un film loué, « Regarder » de « Mon compte » : la TV a déjà ce film → le lecteur ; sinon le panneau. */
  const watch = (filmId: number) => {
    if (watchEntry({ view: castView(useStore.getState().cast, filmId) }) === 'remote') {
      openPlayer(filmId, { from: 'kiosk', ask: false });
      return;
    }
    setDistribution({ phase: 'ready', filmId, fresh: false });
  };
  // La fin d'une location pendant que la borne est ouverte : son panneau se ferme et le visiteur est prévenu. Le lecteur,
  // lui, se ferme de lui-même : tant qu'il est ouvert, la borne ne dit rien dessous.
  useRentalEnd((filmId, title) => {
    setDistribution((d) => (d?.phase === 'ready' && d.filmId === filmId ? null : d));
    if (useStore.getState().isPlayerOpen) return;
    setNotice({
      title: 'Location terminée',
      body: title ? `« ${title} » : la durée de location est écoulée.` : 'La durée de location est écoulée.',
      primary: { label: 'Fermer', onPress: () => setNotice(null) },
    });
  });
  /** « Sur ce téléphone » : le panneau a demandé, le lecteur ne redemande pas et lance le film. */
  const watchHere = (filmId: number) => {
    closeReady();
    openPlayer(filmId, { from: 'kiosk', ask: false });
  };
  /**
   * « Sur ma télé ». Apple avec AirPlay : le Cast de Google n'y existe pas, et le sélecteur d'AirPlay exige un appui
   * direct — le lecteur s'ouvre avec son invite, qui le porte. Ailleurs, le Cast part DANS cet appui (le sélecteur
   * d'appareils exige son activation : ni attente ni promesse avant castFilm), dans la version décidée par le panneau,
   * puis le lecteur montre l'attente.
   */
  const watchOnTv = (filmId: number, entry: 'airplay' | 'cast', version: VersionChoice) => {
    closeReady();
    if (entry === 'airplay') {
      openPlayer(filmId, { from: 'kiosk', ask: true });
      return;
    }
    castFilm(filmId, { version });
    openPlayer(filmId, { from: 'kiosk', ask: false });
  };
  /** Le film part là où le visiteur l'a demandé : ici (le lecteur part de la même décision), ou sur la télé. */
  const launch = (filmId: number, target: ReadyTarget, version: VersionChoice) => {
    if (target === 'here') watchHere(filmId);
    else watchOnTv(filmId, target, version);
  };
  /**
   * « Sur ce téléphone » / « Sur ma télé » : la décision de version, lue au moment de l'appui. La question des
   * sous-titres remplace le contenu du panneau, la cible retenue ; sans aucune version lisible, un message. Rien
   * n'attend : « Sur ma télé » garde l'activation de l'appui jusqu'au Cast.
   */
  const launchFromReady = (filmId: number, target: ReadyTarget) => {
    const decision = versionDecisionFor(useStore.getState(), filmId);
    const step = readyLaunchStep(decision, useStore.getState().getRental(filmId) !== undefined);
    // La location a disparu pendant que le panneau était ouvert : il se ferme, sans parler de version.
    if (step === 'close') {
      closeReady();
      return;
    }
    if (step === 'ask') {
      setReadySub({ view: 'question', target });
      return;
    }
    const version = resolvedVersion(decision);
    if (step === 'refuse' || version === null) {
      setNotice({ title: NO_PLAYABLE_VERSION, primary: { label: 'Fermer', onPress: () => setNotice(null) } });
      return;
    }
    launch(filmId, target, version);
  };
  /**
   * La réponse à la question des sous-titres devient le choix de CE film — jamais la version préférée, que seul « Mon
   * compte » règle — et le film part vers la cible retenue, dans le même appui (le sélecteur d'appareils l'exige).
   */
  const answerQuestion = (filmId: number, target: ReadyTarget, v: VersionChoice) => {
    chooseFilmVersion(filmId, v);
    launch(filmId, target, v);
  };
  /** Une version choisie dans la liste vaut pour ce film ; le panneau revient, sur la nouvelle version. */
  const pickVersion = (filmId: number, v: VersionChoice) => {
    chooseFilmVersion(filmId, v);
    setReadySub(READY_PANEL);
  };
  // Un serveur muet ne doit pas enfermer le visiteur : au bout de KIOSK_RENT_TIMEOUT_MS, l'attente
  // laisse place à un message qui mène à « Mes locations » (la location a pu aboutir) et à « Quitter ».
  // Si la réponse arrive ensuite, le parcours normal reprend (panneau ou message d'erreur).
  const waitingFilmId = distribution?.phase === 'waiting' ? distribution.filmId : null;
  useEffect(() => {
    if (waitingFilmId === null) return;
    const id = window.setTimeout(() => {
      setDistribution(null);
      setNotice({
        title: 'La borne ne répond pas',
        body: 'La location a peut-être été enregistrée : vérifiez dans Mon compte.',
        primary: {
          label: 'Mon compte',
          onPress: () => {
            setNotice(null);
            setAccountOpen(true);
          },
        },
        // La sortie de la borne, comme « quitter » (déclaré plus bas).
        secondary: { label: 'Quitter', onPress: () => setScene('exterior') },
      });
    }, KIOSK_RENT_TIMEOUT_MS);
    return () => window.clearTimeout(id);
  }, [waitingFilmId, setScene]);

  // « quitter » est la SEULE sortie de la borne (avec ses deux relais : « Quitter » du message
  // « Catalogue indisponible » et de l'invitation à redresser le téléphone).
  const quit = useCallback(() => setScene('exterior'), [setScene]);
  // Le « Quitter » du haut demande d'abord confirmation (« Rester » ferme le message ; le geste retour aussi).
  const askQuit = useCallback(() => setNotice({
    title: QUIT_CONFIRM.title,
    body: QUIT_CONFIRM.body,
    primary: { label: QUIT_CONFIRM.confirm, onPress: quit },
    secondary: { label: QUIT_CONFIRM.stay, onPress: () => setNotice(null) },
  }), [quit]);

  // ----- Catalogue : jamais un écran vide -----
  const catalogue = useMemo(() => allFilms(films), [films]);
  const total = catalogue.length;
  const [waitStart, setWaitStart] = useState(() => Date.now());
  const [now, setNow] = useState(() => Date.now());
  // Le chargement a répondu sans rien rapporter : inutile de faire patienter 8 s.
  const [loadFailed, setLoadFailed] = useState(false);
  useEffect(() => {
    if (total > 0) return;
    const id = window.setInterval(() => setNow(Date.now()), 500);
    return () => window.clearInterval(id);
  }, [total, waitStart]);
  const catalog = catalogState(total, now - waitStart, loadFailed);

  const requestCatalog = useCallback(() => {
    void loadFilmsFromApi().finally(() => {
      setLoadFailed(allFilms(useStore.getState().films).length === 0);
    });
  }, [loadFilmsFromApi]);
  // La borne ne s'en remet pas au préchargement fait au chargement de la page : si le catalogue
  // manque à son ouverture (préchargement en échec, ou pas encore arrivé), elle le demande.
  useEffect(() => {
    if (allFilms(useStore.getState().films).length === 0) requestCatalog();
  }, [requestCatalog]);

  const retryCatalog = useCallback(() => {
    const t = Date.now();
    setWaitStart(t);
    setNow(t);
    setLoadFailed(false);
    requestCatalog();
  }, [requestCatalog]);

  // Film affiché : celui qu'on a choisi, sinon le premier de Nouveautés (ou du premier rayon garni).
  const displayed = useMemo<Film | null>(() => {
    const chosen = selectedId === null ? undefined : catalogue.find((f) => f.id === selectedId);
    return chosen ?? filmsForTab(films, firstNonEmptyTab(films), 'rayon')[0] ?? null;
  }, [catalogue, films, selectedId]);

  // ----- Recherche -----
  // Choisir un résultat affiche le film et ramène aux rayons, sur l'onglet de SON rayon : le
  // parcours est remonté (clé) pour repartir de cet onglet, bande au début.
  const [browse, setBrowse] = useState<{ key: number; tab?: KioskTab }>({ key: 0 });
  const closeSearch = useCallback(() => setMode('browse'), []);
  // Le texte tapé passe de la recherche à la commande et revient avec elle. La commande l'écrit à chaque frappe dans
  // une référence (sans rendre la borne) ; il n'est lu qu'au retour.
  const [searchQuery, setSearchQuery] = useState('');
  const orderTypedRef = useRef('');
  const openOrder = (query: string) => {
    setSearchQuery(query);
    orderTypedRef.current = query;
    setMode('order');
  };
  const closeOrder = () => {
    setSearchQuery(orderTypedRef.current);
    setMode('search');
  };
  // « Voir la fiche » de la commande : la fiche ne s'ouvre que sur un film présent au catalogue (useOpenFilmById).
  const openFilmById = useOpenFilmById({
    onOpen: (filmId) => {
      setSelectedId(filmId);
      setMode('browse');
      openDetail();
    },
    onNotice: setNotice,
  });
  const pickFromSearch = (film: Film) => {
    setSelectedId(film.id);
    setBrowse((current) => ({ key: current.key + 1, tab: film.aisle ?? 'tous' }));
    setMode('browse');
  };

  // ----- Détail du film affiché : versions jouables et copies restantes -----
  // La réponse porte l'identifiant du film demandé : celle d'un film qu'on ne regarde déjà plus
  // est ignorée. En cas d'échec le détail reste inconnu (version « — », stock non vérifié).
  const [detail, setDetail] = useState<{ filmId: number; viewerId: number | null; data: KioskFilmDetail } | null>(null);
  // L'échec est retenu (pour ce film) : la fiche le dit, et sa réouverture redemande le détail.
  const [detailFailed, setDetailFailed] = useState<number | null>(null);
  const [detailRetry, setDetailRetry] = useState(0);
  const displayedId = displayed?.id ?? null;
  const displayedTmdbId = displayed?.tmdb_id ?? null;
  // Les exemplaires libres et la réservation sont comptés pour CE visiteur : le détail se relit au changement de compte.
  const viewerId = authUser?.id ?? null;
  useEffect(() => {
    if (displayedId === null || displayedTmdbId === null) return;
    let cancelled = false;
    api.films.getById(displayedTmdbId).then(
      (film) => {
        if (cancelled) return;
        // Une réponse sans contenu est un échec, pas une exception au milieu du rendu.
        if (!film?.rental_status) throw new Error('détail incomplet');
        setDetailFailed(null);
        setDetail({
          filmId: displayedId,
          viewerId,
          data: {
            vf: !!film.has_vf,
            vo: !!film.has_vo,
            copiesLeft: film.rental_status.available_copies,
            stock: film.rental_status.stock,
            returns: (film.rental_status.active_returns ?? []).map((r) => ({ atMs: parseServerDate(r.expires_at), mine: r.mine })),
            holds: (film.rental_status.holds ?? []).map((h) => ({ atMs: parseServerDate(h.held_until), mine: h.mine })),
            myReservation: myReservationFrom(film.rental_status.my_reservation),
            directors: (film.directors ?? []).map((d) => d.name),
            cast: (film.actors ?? []).map((a) => a.name),
            roles: (film.actors ?? []).map((a) => ({ name: a.name, character: a.character ?? '' })),
            titleOriginal: film.title_original ?? null,
          },
        });
      },
    ).catch(() => {
      // Détail indisponible : la fiche reste utilisable (elle le dit), le serveur tranchera à la location.
      if (!cancelled) setDetailFailed(displayedId);
    });
    return () => {
      cancelled = true;
    };
  }, [displayedId, displayedTmdbId, detailRetry, viewerId]);
  // Lu pour un autre compte (connexion, déconnexion) : rien d'affiché jusqu'à la relecture pour celui-ci.
  const currentDetail = detail !== null && detail.filmId === displayedId && detail.viewerId === viewerId ? detail.data : null;
  // Après une réservation (ou son annulation), la fiche relit le détail : exemplaires, rang, tenue.
  const refreshDetail = useCallback(() => setDetailRetry((n) => n + 1), []);

  const closeNotice = useCallback(() => setNotice(null), []);
  const rewind = useKioskRewind({ onNotice: setNotice });
  const gate = useHandsGate({ deviceHasFilm: deviceHasReturnFilm(retourData, isPc), onNotice: setNotice });
  const { returningId, askReturn, startReturn } = useKioskReturn({
    films: catalogue, onNotice: setNotice, onReview: setReviewFilmId, beforeReturn: rewind.cancel, rewindingId: rewind.rewindingId,
    onAsk: returnFilm.want, playFilm: returnFilm.play, gate,
  });
  // Un film à l'écran, ou la phase de distribution ouverte : l'écran de la borne ne répond plus (un appui passe le film).
  const busy = distribution !== null || returnFilm.playing;

  // ----- Connexion de la borne -----
  // `then` est ce que le visiteur voulait faire quand la connexion s'est imposée (louer) : on le
  // reprend une fois connecté. Une phrase de récupération pas encore confirmée garde le panneau
  // ouvert, quoi qu'il arrive : elle ne se retrouve nulle part ailleurs.
  const [authOpen, setAuthOpen] = useState(false);
  // L'action en attente vit hors du rendu : une connexion annulée pendant qu'elle était en cours
  // aboutit après coup et rappelle un `finishAuth` d'un rendu passé — il ne doit plus rien trouver.
  const [pendingAction] = useState(createPendingAction);
  const pendingPhrase = useStore((state) => state.recoveryPhrase);
  const authVisible = authOpen || pendingPhrase !== null;

  const requestAuth = useCallback((then?: () => void) => {
    pendingAction.set(then);
    setAuthOpen(true);
  }, [pendingAction]);
  const cancelAuth = useCallback(() => {
    pendingAction.cancel();
    setAuthOpen(false);
  }, [pendingAction]);
  const finishAuth = useCallback(() => {
    const then = pendingAction.take();
    setAuthOpen(false);
    then?.();
  }, [pendingAction]);
  // « MA LISTE ☆ » sur l'ardoise du parcours et de la fiche (livraison 3) : la liste « À voir plus tard » du compte.
  const watchlist = useWatchlist({ isAuthenticated, userId: authUser?.id ?? null, onRequestAuth: requestAuth });
  const watchStar = (film: Film) => <KioskWatchStar film={film} watchlist={watchlist} isAuthenticated={isAuthenticated} onRequestAuth={requestAuth} onNotice={setNotice} />;
  const openAccount = () => {
    if (authVisible) return;
    // Le compte se pose au même niveau que la recherche : on la ferme d'abord, sinon il s'ouvrirait dessous.
    closeSearch();
    if (!isAuthenticated || !authUser) {
      // Une fois connecté, on arrive directement sur « Mon compte ».
      requestAuth(() => setAccountOpen(true));
      return;
    }
    // Le compte se consulte à tout moment, sans avoir à louer d'abord (Rusmir, 17/11/2026).
    setAccountOpen(true);
  };
  // « Mon compte » ouvert alors que la session n'existe plus (cookie expiré ou supprimé pendant la visite : la relecture
  // du compte répond 401) : pas de compte fantôme au pseudo vide — la connexion est redemandée, et le compte rouvert après.
  useEffect(() => {
    if (accountOpen && !isAuthenticated) {
      setAccountOpen(false);
      requestAuth(() => setAccountOpen(true));
    }
  }, [accountOpen, isAuthenticated, requestAuth]);
  // Un autre visiteur sur la borne partagée (ou une déconnexion) : le panneau, donc le quiz en cours, est démonté.
  useEffect(() => { setCreditHelp(null); }, [authUser?.id]);
  // Compte fermé : la liste « Mes mains » se ferme avec lui.
  useEffect(() => { if (!accountOpen) setHandsOpen(false); }, [accountOpen]);
  // Compte fermé, déconnexion ou droits perdus (relecture du compte) : la page « Administration » se ferme.
  useEffect(() => {
    if (!accountOpen || !authUser?.is_admin) setAdminOpen(false);
  }, [accountOpen, authUser?.is_admin]);

  // ----- « Location terminée » / « Vous êtes déconnecté » (refonte du Cast, spec 2026-11-18, § 5.2 bis) -----
  // La location du film qui passait sur la TV a disparu (échéance, retour), ou le compte s'est déconnecté (la location
  // continue, castEndNotice) : le service a arrêté la TV et laissé ce message. Le lecteur ne peut pas le dire (il ne
  // dessine rien sans location) : la borne le dit, après ses propres messages, et le fermer l'efface (castDismiss). Un
  // lecteur resté ouvert sans location est fermé d'abord.
  const castEndFilmTitle = castNotice ? catalogue.find((f) => f.id === castNotice.filmId)?.title : undefined;
  const castEnd = castEndNotice(castNotice?.code, castEndFilmTitle);
  const rentalStep = castEnd ? rentalOverStep({ playerOpen: isPlayerOpen, playerHasRental }) : null;
  useEffect(() => {
    if (rentalStep === 'close-player') closePlayer();
  }, [rentalStep, closePlayer]);
  const rentalOverNotice: KioskNoticeSpec | null =
    castEnd && rentalStep === 'show' ? { title: castEnd.title, body: castEnd.body, primary: { label: 'Fermer', onPress: castDismiss } } : null;

  const overlay: KioskNoticeSpec | null =
    catalog === 'unavailable'
      ? {
          title: 'Catalogue indisponible',
          body: 'Vérifiez votre connexion.',
          primary: { label: 'Réessayer', onPress: retryCatalog },
          // Le message couvre la barre du haut : sans ce bouton, un visiteur hors ligne
          // n'aurait plus aucun moyen de revenir à la devanture.
          secondary: { label: 'Quitter', onPress: quit },
        }
      : notice ?? rentalOverNotice;

  // La proposition de rendre un film vu, une fois par ouverture de la borne, quand rien d'autre n'est ouvert.
  const atRest = !welcome && isAuthenticated && !isPlayerOpen && overlay === null && !busy && reviewFilmId === null && creditHelp === null && !authVisible;
  const { settled: returnSettled } = useReturnPrompt({
    active: atRest,
    startReturn,
    onAsk: returnFilm.want,
    onNotice: setNotice,
    films: catalogue,
    gate,
  });
  // Les avis de l'arrivée (commande arrivée, film réservé revenu) : après la proposition, quand aucun message n'est ouvert.
  useArrivalNotices({
    active: atRest && returnSettled && notice === null && total > 0 && !detailOpen && !accountOpen && mode !== 'search' && mode !== 'order',
    onNotice: setNotice,
    onOpenFilm: (film) => { setSelectedId(film.id); setMode('browse'); openDetail(); },
    films: catalogue,
  });

  // ----- Geste retour : il agit DANS la borne, il ne la quitte jamais -----
  // Une seule garde pour toute la borne, reposée dès qu'elle a servi : le geste (ou le bouton
  // retour du navigateur) ferme ce qui est ouvert, du plus haut au plus bas (kioskBackAction) ;
  // à la racine il ne fait rien, sinon rappeler où est la sortie. Le lecteur, lui, porte sa
  // propre garde, posée au-dessus de celle-ci.
  // Compteur plutôt que booléen : chaque geste relance les deux secondes du rappel.
  const [quitHintTick, setQuitHintTick] = useState(0);
  const quitHint = quitHintTick > 0;
  useEffect(() => {
    if (quitHintTick === 0) return;
    const id = window.setTimeout(() => setQuitHintTick(0), 2200);
    return () => window.clearTimeout(id);
  }, [quitHintTick]);

  const onBack = () => {
    setTrapArmed(false);
    back();
  };
  const back = () => {
    const action = kioskBackAction({
      playerOpen: isPlayerOpen,
      noticeOpen: overlay !== null,
      waiting: distribution?.phase === 'waiting',
      filmPlaying: filmShowing,
      readyOpen,
      questionOpen: readyOpen && readySub.view === 'question',
      versionOpen: readyOpen && readySub.view === 'versions',
      accountOpen,
      reviewOpen: reviewFilmId !== null,
      creditHelpOpen: creditHelp !== null,
      prefOpen: accountOpen && prefOpen,
      handsOpen: accountOpen && handsOpen,
      adminOpen: accountOpen && adminOpen && !!authUser?.is_admin,
      noticeClosable: catalog !== 'unavailable',
      authOpen,
      phrasePending: pendingPhrase !== null,
      searchOpen: mode === 'search',
      orderOpen: mode === 'order',
      detailOpen,
      trailerOpen: detailOpen && detailTab === 'bande-annonce',
    });
    if (action === 'close-player') closePlayer();
    else if (action === 'skip-film') skipShowing();
    // Le message de la borne d'abord ; sinon c'est « Location terminée », qui vient du Cast.
    else if (action === 'close-notice') {
      if (notice) closeNotice();
      else castDismiss();
    }
    // La question ou la liste referment leur vue : le panneau revient, rien n'est lancé.
    else if (action === 'close-question' || action === 'close-version') setReadySub(READY_PANEL);
    else if (action === 'close-ready') closeReady();
    else if (action === 'close-review') setReviewFilmId(null);
    else if (action === 'close-credit-help') setCreditHelp(null);
    else if (action === 'close-pref') setPrefOpen(false);
    else if (action === 'close-hands') setHandsOpen(false);
    else if (action === 'close-admin') setAdminOpen(false);
    else if (action === 'close-account') setAccountOpen(false);
    else if (action === 'cancel-auth') cancelAuth();
    else if (action === 'close-trailer') setDetailTab('resume');
    else if (action === 'close-detail') closeDetail();
    else if (action === 'close-order') closeOrder();
    else if (action === 'close-search') closeSearch();
    else if (overlay === null && !authVisible && !busy) setQuitHintTick((tick) => tick + 1);
  };
  // Sur PC, Échap fait ce que fait le geste retour d'un téléphone (le lecteur a sa propre touche Échap).
  const onBackRef = useRef(back);
  useEffect(() => {
    onBackRef.current = back;
  });
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      if (useStore.getState().isPlayerOpen) return;
      onBackRef.current();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  const guardArmed = useArmedAfterMount();
  const [trapArmed, setTrapArmed] = useState(true);
  useBackGuard(guardArmed && trapArmed, onBack);
  useEffect(() => {
    if (trapArmed) return;
    const id = window.setTimeout(() => setTrapArmed(true), 0);
    return () => window.clearTimeout(id);
  }, [trapArmed]);

  // Tirer vers le bas en haut de page recharge la page sur Chrome Android — et une page rechargée
  // a quitté la borne, ce que seul « Quitter » doit faire. Le blog de Chrome : couper l'enchaînement
  // du défilement sur l'élément qui définit la fenêtre (html ou body) désactive ce geste. Le temps
  // que la borne est ouverte seulement.
  useEffect(() => {
    const targets = [document.documentElement, document.body];
    const before = targets.map((el) => el.style.overscrollBehaviorY);
    for (const el of targets) el.style.overscrollBehaviorY = 'none';
    return () => {
      targets.forEach((el, i) => {
        el.style.overscrollBehaviorY = before[i];
      });
    };
  }, []);

  // Un appui long ouvre le menu du navigateur sur Android (« ouvrir l'image », « télécharger »…) :
  // pas sur une borne. Les champs de saisie et la phrase de récupération le gardent, pour coller et copier.
  const blockContextMenu = (event: MouseEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement;
    if (!target.closest('input, textarea, code')) event.preventDefault();
  };

  // Téléphone en paysage : la borne s'efface (elle garde son état) devant l'invitation à
  // redresser l'appareil. Sous le lecteur, elle est inerte : ni focus clavier, ni appui.
  const hidden = phoneLandscape;

  // Le film dont la vidéo de distribution montre (ou va montrer) la K7 : celui qu'on loue, sinon celui de la confirmation.
  const filmPhaseId = distribution?.phase === 'film' || distribution?.phase === 'waiting' ? distribution.filmId : filmCandidateId;
  const distributionRented = useMemo(() => {
    if (filmPhaseId === null) return null;
    const f = catalogue.find((c) => c.id === filmPhaseId);
    return { title: f?.title ?? 'Titre indisponible', tmdbId: f?.tmdb_id ?? null, year: yearOf(f?.release_date) };
  }, [filmPhaseId, catalogue]);
  const returnRented = useMemo(() => {
    if (returnFilm.filmId === null) return null;
    const f = catalogue.find((c) => c.id === returnFilm.filmId);
    return { title: f?.title ?? 'Titre indisponible', tmdbId: f?.tmdb_id ?? null, year: yearOf(f?.release_date) };
  }, [returnFilm.filmId, catalogue]);

  return (
    <>
    <div className={`${styles.root} ${hidden ? states.rootHidden : ''}`} data-decor={decor && decorLoaded ? '' : undefined} inert={isPlayerOpen || hidden} onContextMenu={blockContextMenu}>
      {/* La vidéo de distribution : dans la borne, sous son écran (qui est l'écran filmé) et au-dessus de tout le reste.
          Toujours montée, pour que le crochet trouve sa balise à la réponse du serveur ; visible en phase « film ». */}
      <KioskDistributionFilm
        ref={filmLayerRef}
        film={variant.film}
        sheets={variantAssets}
        onTap={tapFilm}
        player={distributionFilm}
        active={filmPlaying}
        stage={filmStage}
        letterbox={filmLetterbox}
        decor={decor !== null && decorLoaded}
        rented={distributionRented}
      />
      {/* Le film du retour de la K7 : même calque, sa propre vidéo. */}
      <KioskDistributionFilm
        ref={returnFilm.layerRef}
        film={returnFilm.film}
        sheets={returnFilm.sheets}
        onTap={tapReturn}
        player={returnFilm.player}
        active={returnFilm.playing}
        stage={filmStage}
        letterbox={filmLetterbox}
        decor={decor !== null && decorLoaded}
        rented={returnRented}
      />
      <div className={styles.sign} aria-hidden="true">
        {/* Décor : l'enseigne est une image rendue (voir .neonImg). Son conteneur est masqué aux lecteurs d'écran. */}
        <img className={styles.neonImg} src="/kiosk/neon-location-247.webp" alt="" width={1345} height={302} decoding="async" draggable={false} />
      </div>

      <div className={styles.body}>
        <Spines tints={SPINES_SIDE} className={`${styles.spines} ${styles.sideVitrine}`} />

        <div className={styles.column}>
          <div className={styles.bezel}>
            <div className={styles.ksPlace}>
            {/* PC : la borne modélisée, derrière son écran — la première image du film de distribution. */}
            {decor && <img className={styles.decor} src={decor.src} alt="" width={decor.largeur} height={decor.hauteur} style={decorStyle(decor.ecran)} decoding="async" draggable={false} onLoad={() => setDecorLoaded(true)} onError={() => setDecorFailed(true)} />}
            {decor && decorLoaded && <div className={styles.decorFade} style={decorStyle(decor.ecran)} aria-hidden="true" />}
            <div ref={screenRef} onClick={filmPlaying ? tapFilm : returnFilm.playing ? tapReturn : undefined} className={`${styles.ks} ${screenLifted ? styles.ksLifted : ''}`} style={{ '--k-dpx': lcdDevicePixel(density), '--k-lcd-n': lcdPitchInDevicePixels(density) } as CSSProperties}>
              <div className={styles.screen} data-mode={mode} data-cast-bar={castBarFilm !== null || undefined} style={layoutVars}>
                <div className={styles.kTop} inert={welcome || overlay !== null || busy}>
                  <div className={styles.kLogo}>
                    VIDÉOCLUB<small>borne 24/7</small>
                  </div>
                  <div className={styles.kNav}>
                    <button type="button" className={styles.kNavBtn} onClick={openAccount}>
                      Compte
                      {isAuthenticated && authUser && (
                        <>
                          {/* L'espace ne se voit pas (bouton en flex) mais sépare les mots pour un lecteur d'écran. */}
                          {' '}
                          <span className={styles.kNavCredits}>{creditsLabel(credits)}</span>
                          {/* Un bonus de la semaine attend : son montant s'ajoute au solde affiché. Aucun message ne surgit. */}
                          {waitingBonus !== null && <span className={styles.kNavBonus} aria-label={`bonus de ${creditsLabel(waitingBonus)} à recevoir`}>+{waitingBonus}</span>}
                        </>
                      )}
                    </button>
                    <button type="button" className={`${styles.kNavBtn} ${quitHint ? styles.kNavHint : ''}`} onClick={askQuit}>
                      Quitter
                      <svg className={styles.kNavTri} viewBox="0 0 9 12" aria-hidden="true">
                        <path d="M8 1 1 6l7 5z" />
                      </svg>
                    </button>
                    <span className={states.srOnly} role="status">
                      {quitHint ? 'Pour sortir de la borne, utilisez le bouton quitter.' : ''}
                    </span>
                  </div>
                </div>

                {/* Sous la fiche détaillée, le parcours reste monté (rayon, page, position de la bande) mais caché. */}
                <div
                  className={styles.kPane}
                  inert={welcome || overlay !== null || busy || authVisible || mode === 'search' || mode === 'order' || detailOpen || accountOpen || creditHelp !== null}
                  style={detailOpen ? { visibility: 'hidden' } : undefined}
                >
                  {catalog === 'loading' && (
                    <p className={styles.kMessage} role="status">
                      Chargement du catalogue…
                    </p>
                  )}
                  {catalog === 'ready' && (
                    <KioskBrowse
                      key={browse.key}
                      initialTab={browse.tab}
                      selectedId={displayed?.id ?? null}
                      versions={currentDetail ? { vf: currentDetail.vf, vo: currentDetail.vo } : null}
                      credits={currentDetail ? creditsLine(currentDetail.directors, currentDetail.cast) : null}
                      onSelect={(film) => setSelectedId(film.id)}
                      onSearch={() => {
                        setSearchQuery('');
                        setMode('search');
                      }}
                      onOpenDetail={openDetail}
                      actionSlot={(film) => (
                        <KioskAction film={film} detail={currentDetail} onNotice={setNotice} onCreditHelp={setCreditHelp} onRequestAuth={requestAuth} onRenting={onRenting} onRented={onRented} onConfirmOpen={wantFilm} onWatch={watch} onReservationChange={refreshDetail} />
                      )}
                      watchSlot={watchStar}
                    />
                  )}
                  {castBarFilm !== null && (
                    <KioskCastBar filmId={castBarFilm} title={catalogue.find((f) => f.id === castBarFilm)?.title ?? 'Film en cours'} />
                  )}
                </div>

                {detailOpen && catalog === 'ready' && displayed && (
                  <div className={styles.kLayer} inert={overlay !== null || busy || authVisible || creditHelp !== null}>
                    <KioskDetail
                      film={displayed}
                      detail={currentDetail}
                      detailFailed={currentDetail === null && detailFailed === displayedId}
                      covered={overlay !== null || busy || authVisible || isPlayerOpen || hidden || creditHelp !== null}
                      tab={detailTab}
                      onTab={setDetailTab}
                      onBack={closeDetail}
                      onOpenFilm={(film) => {
                        setSelectedId(film.id);
                        setDetailTab('resume');
                      }}
                      action={<KioskAction film={displayed} detail={currentDetail} onNotice={setNotice} onCreditHelp={setCreditHelp} onRequestAuth={requestAuth} onRenting={onRenting} onRented={onRented} onConfirmOpen={wantFilm} onWatch={watch} onReservationChange={refreshDetail} />}
                      watch={watchStar(displayed)}
                    />
                  </div>
                )}

                {accountOpen && (
                  <div className={styles.kLayer} inert={overlay !== null || busy || authVisible || reviewFilmId !== null || creditHelp !== null}>
                    <KioskAccount
                      films={catalogue}
                      prefOpen={prefOpen}
                      handsOpen={handsOpen}
                      onHandsOpen={setHandsOpen}
                      onPrefOpen={setPrefOpen}
                      adminOpen={adminOpen}
                      onAdminOpen={setAdminOpen}
                      onWatch={watch}
                      watchlist={watchlist}
                      onReview={(filmId) => setReviewFilmId(filmId)}
                      returningId={returningId}
                      onAskReturn={askReturn}
                      rewindingId={rewind.rewindingId}
                      onRewind={rewind.start}
                      onNotice={setNotice}
                      onCreditHelp={setCreditHelp}
                      creditHelpOpen={creditHelp !== null}
                      onOpenFilm={(filmId) => {
                        setAccountOpen(false);
                        openFilmById(filmId);
                      }}
                      onLogout={() => {
                        setAccountOpen(false);
                        void logout().then((ok) => {
                          if (ok) return;
                          // Le serveur n'a pas reçu la déconnexion : le cookie est toujours là, on ne prétend pas le contraire.
                          setAccountOpen(true);
                          setNotice({
                            title: 'Déconnexion impossible',
                            body: 'Le serveur est injoignable : vous êtes toujours connecté sur cet appareil. Réessayez dès que la connexion revient.',
                            primary: { label: 'Fermer', onPress: () => setNotice(null) },
                          });
                        });
                      }}
                      onBack={() => setAccountOpen(false)}
                    />
                  </div>
                )}

                {creditHelp !== null && (
                  <div className={styles.kLayer} inert={overlay !== null || busy || authVisible}>
                    <KioskCreditHelp
                      request={creditHelp}
                      films={catalogue}
                      onClose={() => setCreditHelp(null)}
                      onOpenAccount={() => { setCreditHelp(null); setAccountOpen(true); }}
                      onReview={(filmId) => { setCreditHelp(null); setReviewFilmId(filmId); }}
                      onNotice={setNotice}
                    />
                  </div>
                )}

                {reviewFilmId !== null && (
                  <div className={styles.kLayer} inert={overlay !== null || authVisible}>
                    <KioskReview
                      filmId={reviewFilmId}
                      title={
                        catalogue.find((f) => f.id === reviewFilmId)?.title ??
                        useStore.getState().rentalHistory.find((h) => h.filmId === reviewFilmId)?.title ??
                        'Titre indisponible'
                      }
                      onDone={() => setReviewFilmId(null)}
                      onBack={() => setReviewFilmId(null)}
                    />
                  </div>
                )}

                {mode === 'search' && catalog === 'ready' && (
                  <div className={styles.kLayer} inert={overlay !== null || busy || authVisible}>
                    <KioskSearch films={catalogue} initialQuery={searchQuery} onPick={pickFromSearch} onBack={closeSearch} onOrder={openOrder} />
                  </div>
                )}

                {mode === 'order' && catalog === 'ready' && (
                  <div className={styles.kLayer} inert={overlay !== null || busy || authVisible}>
                    <KioskOrder
                      films={catalogue}
                      initialQuery={searchQuery}
                      onQueryChange={(q) => { orderTypedRef.current = q; }}
                      onBack={closeOrder}
                      onNotice={setNotice}
                      onRequestAuth={requestAuth}
                      onOpenFilm={openFilmById}
                    />
                  </div>
                )}

                {authVisible && <KioskAuth onDone={finishAuth} onCancel={cancelAuth} />}

                {distribution?.phase === 'waiting' && <KioskWaiting />}
                {distribution?.phase === 'ready' && readyDecision !== null && (() => {
                  const { filmId, fresh } = distribution;
                  return (
                    <KioskReady
                      filmId={filmId}
                      fresh={fresh}
                      title={catalogue.find((f) => f.id === filmId)?.title ?? 'Titre indisponible'}
                      expiresAt={readyRental?.expiresAt ?? null}
                      onWatch={() => launchFromReady(filmId, 'here')}
                      onTv={(entry) => launchFromReady(filmId, entry)}
                      // Ouvert depuis « Mon compte », le compte est déjà dessous : le panneau se ferme et c'est tout.
                      onAccount={() => {
                        closeReady();
                        setAccountOpen(true);
                      }}
                      onLater={closeReady}
                      version={readyVersionRow(readyOffer, readyDecision)}
                      view={readySub.view}
                      rows={readyRows}
                      question={readySub.view === 'question' && readyDecision.kind === 'ask' ? readyDecision : null}
                      onOpenVersions={() => setReadySub({ view: 'versions', expanded: false })}
                      onPickVersion={(v) => pickVersion(filmId, v)}
                      onMoreVersions={() => setReadySub({ view: 'versions', expanded: true })}
                      onAnswer={(v) => {
                        if (readySub.view === 'question') answerQuestion(filmId, readySub.target, v);
                      }}
                      onCloseSub={() => setReadySub(READY_PANEL)}
                    />
                  );
                })()}

                {overlay && <KioskNotice {...overlay} />}

                {welcome && <KioskWelcome films={films.nouveautes ?? []} hint={quitHint} onEnter={() => setWelcome(false)} onQuit={quit} />}

                {/* Allumage des tubes du rétroéclairage : l'écran part du noir et monte, un peu chaud et terne. */}
                {warming && <div className={styles.kWarm} aria-hidden="true" onAnimationEnd={() => setWarming(false)} />}

                {/* Fourmillement de la dalle (FRC) : décor, au-dessus de tout ce que l'écran affiche. */}
                <div className={styles.kFrc} aria-hidden="true" />
              </div>
            </div>
            </div>
          </div>

          {/* Décor sous l'écran (fente, vitrine) : il prend la hauteur qui reste, et s'efface quand il n'en reste pas. */}
          <div className={styles.below}>
            <div className={styles.slot} aria-hidden="true">retour des cassettes</div>
            <div className={styles.vitrine}>
              <Spines tints={SPINES_BELOW} className={styles.spines} />
            </div>
          </div>
        </div>
      </div>
    </div>
    {hidden && !isPlayerOpen && <KioskRotate onQuit={quit} />}
    </>
  );
}
