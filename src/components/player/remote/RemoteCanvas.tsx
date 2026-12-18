'use client';

import { memo, useEffect, useLayoutEffect, useRef, useState } from 'react';
import suivi from '../../../../public/telecommande/suivi.json';
import {
  LIGHT_LAYERS, fadeLevel, fadesMoving, firstLayerRefusal, lightWeights, pressFades, revealCanvas, setFadeMoving,
  setFadeToward, setMix, setsNeeded, steadySet, weightsMoved,
} from './remote-light';
import type { KeyFades, LightLayer, LightWeights, SetFade, TiltPose } from './remote-light';
import type { LayerSet } from './night-mode';
import type { HereVariant, RemoteKey, RemoteRect } from './remote-logic';
import { useTiltLight } from './useTiltLight';
import styles from './RetroRemote.module.css';

// Le relief de la télécommande (docs/superpowers/specs/2026-12-15-telecommande-retro-design.md, § 8 bis), le jour comme
// la nuit : un petit canevas WebGL nu (sans R3F ni three, comme la devanture ExteriorScene.ts est sans R3F) qui additionne
// les couches de lumière rendues dans Blender EN LUMIÈRE LINÉAIRE — un mélange en CSS additionnerait des valeurs encodées
// en sRGB et fausserait les demi-teintes. Chaque couche est lue en sRGB et ramenée en linéaire dans le shader, pondérée
// (lightWeights, le modèle de tools/telecommande/sorties.py), puis la somme repasse en sRGB écrêtée à 1 : la vue
// « Standard » de Blender, sur laquelle les teintes ont été réglées. À la pose de repos, le canevas redonne l'image
// « fixe » le jour, « nuit » la nuit.
//
// Deux jeux de couches : le jour (`images.jour`) et la nuit (`images.nuitCouches` : l'ambiance de nuit et la télé à 10 %
// de sa force du jour, qui éclaire encore de face — décision de Rusmir du 15/12 au soir). Les mêmes poids les mélangent.
// Hors fondu, un seul jeu est sur le GPU (8 textures de 1 080 × 2 153, environ 74 Mo) et chaque pixel lit quatre
// textures. Au passage jour ↔ nuit (LIGHT, coucher, lever), le nouveau jeu se charge pendant que l'ancien reste à
// l'écran ; une fois chargé, un fondu de NIGHT_FADE_MS les mélange (huit lectures par pixel, le temps du fondu), à la
// pose du moment ; puis l'ancien jeu est rendu. Le fondu mélange les deux résultats en sRGB sur la courbe ease-in-out,
// comme l'opacité de la paire de nuit du rendu DOM : le PC (rendu DOM) et le téléphone (canevas) passent de la même façon.
//
// Le canevas a la taille de l'image (pixels du suivi) et se pose dans la plaque de RetroRemote, par-dessus tout le rendu
// DOM (la photo fixe et ses touches, la paire de nuit), sous les voyants, la diode, l'afficheur et les zones d'appui. Il
// peint aussi la touche enfoncée : son rectangle `repeint` pris dans les couches « enfoncée » du jeu (la variante de
// TÉLÉPHONE sur son rectangle), en fondu. Il reste caché tant qu'il n'a rien dessiné ; il n'apparaît que sur un rendu DOM
// posé (hors du fondu de la paire de nuit) et au même jeu que lui, pour que sa première image soit l'image fixe dessous.
// Sans WebGL, faute d'images, ou à la perte du contexte, il se cache et le rendu DOM dessous reprend (repli à la pose de
// repos). Il ne redessine que si les poids, une touche ou le fondu entre les jeux ont changé : au repos, aucune image
// n'est dessinée, la nuit comme le jour.
//
// Il n'existe qu'avec une vraie inclinaison (RemoteRelief, en bas) : ~74 Mo de textures ne se justifient que si la
// lumière bouge. Sur un PC sans gyroscope, avec « moins de mouvement » ou sur refus, rien n'est monté ni chargé : l'image
// fixe du rendu DOM est la pose de repos.

const [W, H] = suivi.taille;
const FULL: RemoteRect = { x: 0, y: 0, l: W, h: H };
const PHONE: RemoteRect = suivi.varianteTelephone;
const N = LIGHT_LAYERS.length;

type KeyState = 'releve' | 'enfonce';
type LayerUrls = Record<KeyState, string[]>;
type LayerFiles = Record<LightLayer, Record<KeyState, string>>;

/**
 * Les adresses d'un jeu de couches, dans l'ordre de LIGHT_LAYERS : l'image entière et la variante de TÉLÉPHONE de
 * l'appareil. Le jour : `images.jour` et `images.telephone.<variante>.<couche>` ; la nuit : `images.nuitCouches` et
 * `images.telephone.<variante>.nuitCouches.<couche>`.
 */
function layerUrls(set: LayerSet, here: HereVariant): { full: LayerUrls; phone: LayerUrls } {
  const full: LayerFiles = set === 'nuit' ? suivi.images.nuitCouches : suivi.images.jour;
  const phone: LayerFiles = set === 'nuit' ? suivi.images.telephone[here].nuitCouches : suivi.images.telephone[here];
  const pick = (layers: LayerFiles, state: KeyState) => LIGHT_LAYERS.map((layer) => layers[layer][state]);
  return {
    full: { releve: pick(full, 'releve'), enfonce: pick(full, 'enfonce') },
    phone: { releve: pick(phone, 'releve'), enfonce: pick(phone, 'enfonce') },
  };
}

// Un rectangle de l'image (`u_dst`, pixels du suivi, origine en haut à gauche) lu dans des textures qui couvrent
// `u_src` : l'image entière, ou le seul rectangle de la variante de TÉLÉPHONE.
const VERTEX = `
attribute vec2 a_corner;
uniform vec2 u_size;
uniform vec4 u_dst;
uniform vec4 u_src;
varying vec2 v_uv;
void main() {
  vec2 p = u_dst.xy + a_corner * u_dst.zw;
  v_uv = (p - u_src.xy) / u_src.zw;
  vec2 clip = p / u_size * 2.0 - 1.0;
  gl_Position = vec4(clip.x, -clip.y, 0.0, 1.0);
}`;

// Un jeu : ses quatre couches (unités 0 à 3) en lumière linéaire, pondérées, repassées en sRGB. Pendant le fondu entre
// le jour et la nuit seulement (CROSSFADE), le second jeu sur les unités 4 à 7, et les deux résultats mélangés par
// `u_mix` (0 le jour, 1 la nuit) : le mélange de l'opacité du rendu DOM.
const FRAGMENT = `
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif
uniform sampler2D u_layer0;
uniform sampler2D u_layer1;
uniform sampler2D u_layer2;
uniform sampler2D u_layer3;
#ifdef CROSSFADE
uniform sampler2D u_layer4;
uniform sampler2D u_layer5;
uniform sampler2D u_layer6;
uniform sampler2D u_layer7;
uniform float u_mix;
#endif
uniform vec4 u_weights;
uniform float u_alpha;
varying vec2 v_uv;
vec3 toLinear(vec3 c) {
  return mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)), step(0.04045, c));
}
vec3 toSrgb(vec3 c) {
  c = clamp(c, 0.0, 1.0);
  return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c));
}
vec3 lit(sampler2D a, sampler2D b, sampler2D c, sampler2D d) {
  return u_weights.x * toLinear(texture2D(a, v_uv).rgb)
    + u_weights.y * toLinear(texture2D(b, v_uv).rgb)
    + u_weights.z * toLinear(texture2D(c, v_uv).rgb)
    + u_weights.w * toLinear(texture2D(d, v_uv).rgb);
}
void main() {
  vec3 color = toSrgb(lit(u_layer0, u_layer1, u_layer2, u_layer3));
#ifdef CROSSFADE
  color = mix(color, toSrgb(lit(u_layer4, u_layer5, u_layer6, u_layer7)), u_mix);
#endif
  gl_FragColor = vec4(color, u_alpha);
}`;

const CROSSFADE = `#define CROSSFADE\n${FRAGMENT}`;

interface Program {
  program: WebGLProgram;
  corner: number;
  dst: WebGLUniformLocation | null;
  src: WebGLUniformLocation | null;
  weights: WebGLUniformLocation | null;
  alpha: WebGLUniformLocation | null;
  mix: WebGLUniformLocation | null;
}

/** Le programme d'un jeu (hors fondu), celui des deux jeux (pendant le fondu) et le quadrilatère qu'ils partagent. */
interface Programs {
  single: Program;
  cross: Program;
  buffer: WebGLBuffer;
}

type Textures = Record<KeyState, WebGLTexture[]>;
/** Les seize textures d'un jeu : quatre couches × relevée/enfoncée × image entière/variante de TÉLÉPHONE. */
interface SetTextures {
  full: Textures;
  phone: Textures;
}

/** Un shader compilé ; refusé (un pilote qui ne l'accepte pas), l'erreur porte le journal du compilateur. */
function compile(gl: WebGLRenderingContext, type: number, source: string): WebGLShader {
  const shader = gl.createShader(type);
  const what = type === gl.VERTEX_SHADER ? 'shader de sommets' : 'shader de fragments';
  if (!shader) throw new Error(`${what} impossible à créer`);
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(`${what} refusé : ${gl.getShaderInfoLog(shader) || '(journal vide)'}`);
  return shader;
}

/** Un programme lié, ses `samplers` échantillonneurs posés sur les unités 0, 1, … ; ses uniformes fixes y vivent. */
function link(gl: WebGLRenderingContext, fragment: string, samplers: number): Program {
  const program = gl.createProgram();
  if (!program) throw new Error('programme impossible à créer');
  const vertex = compile(gl, gl.VERTEX_SHADER, VERTEX);
  const pixels = compile(gl, gl.FRAGMENT_SHADER, fragment);
  gl.attachShader(program, vertex);
  gl.attachShader(program, pixels);
  gl.linkProgram(program);
  // Les shaders partent avec le programme.
  gl.deleteShader(vertex);
  gl.deleteShader(pixels);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(`édition des liens refusée : ${gl.getProgramInfoLog(program) || '(journal vide)'}`);
  gl.useProgram(program);
  gl.uniform2f(gl.getUniformLocation(program, 'u_size'), W, H);
  for (let i = 0; i < samplers; i++) gl.uniform1i(gl.getUniformLocation(program, `u_layer${i}`), i);
  return {
    program,
    corner: gl.getAttribLocation(program, 'a_corner'),
    dst: gl.getUniformLocation(program, 'u_dst'),
    src: gl.getUniformLocation(program, 'u_src'),
    weights: gl.getUniformLocation(program, 'u_weights'),
    alpha: gl.getUniformLocation(program, 'u_alpha'),
    mix: gl.getUniformLocation(program, 'u_mix'),
  };
}

function createPrograms(gl: WebGLRenderingContext): Programs {
  const buffer = gl.createBuffer();
  if (!buffer) throw new Error('tampon impossible à créer');
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]), gl.STATIC_DRAW);
  return { single: link(gl, FRAGMENT, N), cross: link(gl, CROSSFADE, 2 * N), buffer };
}

/** Les octets de l'image tels quels : ni profil de couleur appliqué au décodage, ni prémultiplication. */
async function loadBitmap(url: string): Promise<ImageBitmap> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return createImageBitmap(await response.blob(), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
}

/**
 * Toutes les images, ou aucune : une seule qui manque, et celles déjà décodées sont rendues. L'erreur garde la première
 * couche refusée et sa raison (adresse et statut HTTP, ou l'erreur de décodage), pour la trace en console.
 */
async function loadAll(set: LayerSet, urls: string[]): Promise<ImageBitmap[]> {
  const settled = await Promise.allSettled(urls.map(loadBitmap));
  const bitmaps = settled.flatMap((s) => (s.status === 'fulfilled' ? [s.value] : []));
  if (bitmaps.length === urls.length) return bitmaps;
  for (const bitmap of bitmaps) bitmap.close();
  throw new Error(`couches ${set === 'nuit' ? 'de la nuit' : 'du jour'} incomplètes (${urls.length - bitmaps.length} sur ${urls.length}) ; première : ${firstLayerRefusal(urls, settled)}`);
}

function upload(gl: WebGLRenderingContext, image: ImageBitmap): WebGLTexture {
  const texture = gl.createTexture();
  if (!texture) throw new Error('texture impossible à créer');
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image);
  // Le canevas a la taille de l'image : chaque fragment tombe sur le centre d'un texel, sans rééchantillonnage.
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  return texture;
}

/** Les seize textures d'un jeu, chargées et décodées ensemble. */
async function loadSet(gl: WebGLRenderingContext, set: LayerSet, here: HereVariant): Promise<SetTextures> {
  const urls = layerUrls(set, here);
  const bitmaps = await loadAll(set, [urls.full.releve, urls.full.enfonce, urls.phone.releve, urls.phone.enfonce].flat());
  if (gl.isContextLost()) {
    for (const bitmap of bitmaps) bitmap.close();
    throw new Error('contexte perdu pendant le chargement');
  }
  const textures = bitmaps.map((bitmap) => {
    const texture = upload(gl, bitmap);
    bitmap.close();
    return texture;
  });
  const group = (i: number) => textures.slice(i * N, (i + 1) * N);
  return { full: { releve: group(0), enfonce: group(1) }, phone: { releve: group(2), enfonce: group(3) } };
}

function releaseSet(gl: WebGLRenderingContext, s: SetTextures): void {
  for (const texture of [...s.full.releve, ...s.full.enfonce, ...s.phone.releve, ...s.phone.enfonce]) gl.deleteTexture(texture);
}

function releasePrograms(gl: WebGLRenderingContext, p: Programs): void {
  gl.deleteProgram(p.single.program);
  gl.deleteProgram(p.cross.program);
  gl.deleteBuffer(p.buffer);
}

/**
 * L'état du contexte, posé à chaque dessin : un contexte rendu, ou deux montages croisés sur le même canevas (double
 * montage de React en développement), ne laissent jamais un programme ou un tampon d'un autre montage.
 */
function bind(gl: WebGLRenderingContext, prog: Program, buffer: WebGLBuffer): void {
  gl.useProgram(prog.program);
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  gl.enableVertexAttribArray(prog.corner);
  gl.vertexAttribPointer(prog.corner, 2, gl.FLOAT, false, 0, 0);
  gl.viewport(0, 0, W, H);
  gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
}

interface ReliefCanvas {
  setPose: (pose: TiltPose) => void;
  setPressed: (key: RemoteKey | null) => void;
  setSet: (set: LayerSet) => void;
  setSettled: (settled: boolean) => void;
  dispose: () => void;
}

/**
 * Le canevas du relief, hors de React : chargement des jeux de couches (celui qu'on voit, et le voulu pendant un passage
 * jour ↔ nuit ; setsNeeded), dessin à la demande (une image d'animation au plus par changement, puis tant qu'un fondu de
 * touche ou entre les jeux est en route), perte et retour du contexte. `onReady` dit si le canevas montre la
 * télécommande (vrai quand il apparaît, faux à la perte du contexte ou sur une panne).
 */
function createReliefCanvas(
  canvas: HTMLCanvasElement,
  i: { here: HereVariant; pose: TiltPose; pressed: RemoteKey | null; set: LayerSet; settled: boolean; onReady: (ready: boolean) => void },
): ReliefCanvas {
  const gl = canvas.getContext('webgl', {
    alpha: false, antialias: false, depth: false, stencil: false, premultipliedAlpha: false, preserveDrawingBuffer: false,
  });
  if (gl === null) {
    // Repli silencieux pour le visiteur (l'image fixe reste), mais une fonction absente se dit en console.
    console.warn('[télécommande] relief indisponible (WebGL refusé par le navigateur), image fixe');
    return { setPose: () => {}, setPressed: () => {}, setSet: () => {}, setSettled: () => {}, dispose: () => {} };
  }

  let programs: Programs | null = null;
  const sets = new Map<LayerSet, SetTextures>();
  const loading = new Set<LayerSet>();
  let want: LayerSet = i.set;
  let settled = i.settled;
  let fade: SetFade = steadySet(want);
  let weights: LightWeights = lightWeights(i.pose);
  let drawn: LightWeights | null = null;
  let keyFades: KeyFades = pressFades({}, i.pressed, performance.now());
  let frame = 0;
  let shown = false;
  let disposed = false;
  // Une panne de chargement ou de compilation : le rendu DOM reprend pour de bon.
  let broken = false;
  // Un contexte perdu rend caducs les chargements en route.
  let generation = 0;

  const show = (on: boolean) => {
    if (shown === on) return;
    shown = on;
    canvas.style.visibility = on ? 'visible' : '';
    i.onReady(on);
  };

  const rect = (prog: Program, dst: RemoteRect, src: RemoteRect, groups: WebGLTexture[][], alpha: number) => {
    gl.uniform4f(prog.dst, dst.x, dst.y, dst.l, dst.h);
    gl.uniform4f(prog.src, src.x, src.y, src.l, src.h);
    gl.uniform1f(prog.alpha, alpha);
    groups.forEach((textures, g) => {
      textures.forEach((texture, unit) => {
        gl.activeTexture(gl.TEXTURE0 + g * N + unit);
        gl.bindTexture(gl.TEXTURE_2D, texture);
      });
    });
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  };

  const request = () => {
    if (frame === 0 && programs !== null && !disposed && !broken) frame = requestAnimationFrame(draw);
  };
  const redraw = () => {
    drawn = null;
    request();
  };

  /** Charge le jeu qui manque, rend celui qui ne sert plus (setsNeeded) : un seul hors fondu, deux au plus. */
  const keepNeeded = (now: number) => {
    const needed = setsNeeded(fade, want, now);
    for (const set of needed) if (!sets.has(set) && !loading.has(set)) void load(set);
    for (const [set, textures] of sets) {
      if (needed.includes(set)) continue;
      releaseSet(gl, textures);
      sets.delete(set);
    }
  };

  /** Vers le jeu voulu : le fondu part dès qu'il est chargé (l'ancien reste à l'écran d'ici là), d'un coup s'il est caché. */
  const retarget = () => {
    if (programs === null || broken || disposed) return;
    const now = performance.now();
    const next = setFadeToward(fade, want, sets.has(want), now, !shown);
    const moved = next !== fade;
    fade = next;
    keepNeeded(now);
    if (moved) redraw();
  };

  const fail = () => {
    broken = true;
    // Un autre jeu encore en route se rendra lui-même à son arrivée.
    generation += 1;
    cancelAnimationFrame(frame);
    frame = 0;
    if (!gl.isContextLost()) for (const textures of sets.values()) releaseSet(gl, textures);
    sets.clear();
    loading.clear();
    show(false);
  };

  const load = async (set: LayerSet) => {
    const mine = generation;
    loading.add(set);
    try {
      const textures = await loadSet(gl, set, i.here);
      if (disposed || mine !== generation || gl.isContextLost()) {
        if (!gl.isContextLost()) releaseSet(gl, textures);
        return;
      }
      loading.delete(set);
      sets.set(set, textures);
      retarget();
      redraw();
    } catch (err) {
      // Un chargement rendu caduc par une perte du contexte ne dit rien ; une vraie panne (couche introuvable, image
      // indécodable) : le rendu DOM reprend sans rien dire au visiteur, et la console garde la raison (adresses
      // publiques /telecommande/…).
      if (disposed || mine !== generation) return;
      console.warn('[télécommande] relief indisponible, image fixe', err);
      fail();
    }
  };

  const draw = (now: number) => {
    frame = 0;
    const p = programs;
    if (p === null || broken || gl.isContextLost()) return;
    const mix = setMix(fade, now);
    // Un jeu hors fondu (quatre lectures par pixel), les deux pendant (huit), mélangés par `mix`.
    const shownSets = mix <= 0 ? [sets.get('jour')] : mix >= 1 ? [sets.get('nuit')] : [sets.get('jour'), sets.get('nuit')];
    // Le jeu à montrer n'est pas encore là (premier chargement) : rien à dessiner, le rendu DOM reste à l'écran.
    if (shownSets.some((s) => s === undefined)) return;
    const group = shownSets as SetTextures[];
    const prog = group.length === 2 ? p.cross : p.single;
    bind(gl, prog, p.buffer);
    gl.uniform4f(prog.weights, ...(LIGHT_LAYERS.map((layer) => weights[layer]) as [number, number, number, number]));
    if (group.length === 2) gl.uniform1f(prog.mix, mix);
    gl.disable(gl.BLEND);
    rect(prog, FULL, FULL, group.map((s) => s.full.releve), 1);
    rect(prog, PHONE, PHONE, group.map((s) => s.phone.releve), 1);
    // La touche enfoncée : son rectangle des couches « enfoncée » du jeu (des deux pendant le fondu), en fondu sur la relevée.
    gl.enable(gl.BLEND);
    for (const key of Object.keys(keyFades) as RemoteKey[]) {
      const kf = keyFades[key];
      const level = kf === undefined ? 0 : fadeLevel(kf, now);
      if (level <= 0) continue;
      if (key === 'telephone') rect(prog, PHONE, PHONE, group.map((s) => s.phone.enfonce), level);
      else rect(prog, suivi.touches[key].repeint, FULL, group.map((s) => s.full.enfonce), level);
    }
    drawn = weights;
    if (revealCanvas({ shown, settled, fade, want, now })) show(true);
    if (fadesMoving(keyFades, now) || setFadeMoving(fade, now)) request();
    // Le fondu entre les jeux fini : l'ancien jeu est rendu au GPU.
    else keepNeeded(now);
  };

  const start = () => {
    try {
      programs = createPrograms(gl);
    } catch (err) {
      // Shader ou programme refusé (un pilote qui ne l'accepte pas) : le rendu DOM reste, la console garde le journal.
      console.warn('[télécommande] relief indisponible, image fixe', err);
      broken = true;
      return;
    }
    fade = steadySet(want);
    retarget();
  };

  const onLost = (e: Event) => {
    // Sans preventDefault, le navigateur ne rendrait jamais le contexte.
    e.preventDefault();
    generation += 1;
    // Programmes et textures meurent avec le contexte.
    programs = null;
    sets.clear();
    loading.clear();
    fade = steadySet(want);
    cancelAnimationFrame(frame);
    frame = 0;
    show(false);
  };
  const onRestored = () => {
    if (!broken && !disposed) start();
  };
  canvas.addEventListener('webglcontextlost', onLost);
  canvas.addEventListener('webglcontextrestored', onRestored);
  start();

  return {
    setPose(pose) {
      weights = lightWeights(pose);
      if (weightsMoved(drawn, weights)) request();
    },
    setPressed(key) {
      keyFades = pressFades(keyFades, key, performance.now());
      request();
    },
    setSet(set) {
      if (set === want) return;
      want = set;
      retarget();
    },
    setSettled(next) {
      if (next === settled) return;
      settled = next;
      // Un canevas encore caché peut apparaître maintenant que le rendu DOM dessous est posé.
      if (next && !shown) redraw();
    },
    dispose() {
      disposed = true;
      generation += 1;
      cancelAnimationFrame(frame);
      frame = 0;
      canvas.removeEventListener('webglcontextlost', onLost);
      canvas.removeEventListener('webglcontextrestored', onRestored);
      if (!gl.isContextLost()) {
        for (const textures of sets.values()) releaseSet(gl, textures);
        if (programs !== null) releasePrograms(gl, programs);
      }
      sets.clear();
      loading.clear();
      programs = null;
      show(false);
    },
  };
}

export interface RemoteCanvasProps {
  /** L'appareil : la touche TÉLÉPHONE porte son nom (variante de `varianteTelephone`). */
  here: HereVariant;
  /** La touche enfoncée à l'image (de l'appui au relâchement), comme pour le rendu DOM. */
  pressed: RemoteKey | null;
  /** La pose lissée à dessiner (useTiltLight). */
  pose: TiltPose;
  /** Le jeu de couches voulu, le jour ou la nuit (nightLayers de night-mode.ts). */
  set: LayerSet;
  /** Le rendu DOM dessous est posé, hors du fondu de sa paire de nuit : un canevas encore caché peut y apparaître. */
  settled: boolean;
  /** Vrai quand le canevas apparaît ; faux à la perte du contexte, sur une panne et au démontage. */
  onDrawing: (drawing: boolean) => void;
}

/** Les couches du jeu voulu mélangées à la pose donnée, par-dessus le rendu DOM de la télécommande. */
export const RemoteCanvas = memo(function RemoteCanvas({ here, pressed, pose, set, settled, onDrawing }: RemoteCanvasProps) {
  const ref = useRef<HTMLCanvasElement>(null);
  const view = useRef<ReliefCanvas | null>(null);
  const latest = useRef({ pose, pressed, set, settled, onDrawing });
  useLayoutEffect(() => {
    latest.current = { pose, pressed, set, settled, onDrawing };
  });

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const at = latest.current;
    const v = createReliefCanvas(canvas, {
      here, pose: at.pose, pressed: at.pressed, set: at.set, settled: at.settled, onReady: (on) => latest.current.onDrawing(on),
    });
    view.current = v;
    return () => {
      v.dispose();
      view.current = null;
    };
  }, [here]);

  useEffect(() => {
    view.current?.setPose(pose);
  }, [pose]);

  useEffect(() => {
    view.current?.setPressed(pressed);
  }, [pressed]);

  useEffect(() => {
    view.current?.setSet(set);
  }, [set]);

  useEffect(() => {
    view.current?.setSettled(settled);
  }, [settled]);

  return <canvas ref={ref} className={styles.canvas} width={W} height={H} aria-hidden="true" />;
});

/**
 * Le relief, le jour comme la nuit : écoute l'inclinaison (useTiltLight) et ne monte le canevas, donc ne charge ses
 * couches, qu'à la première mesure valable (lightSurface, arbitrage du contrôleur du 15/12). Jusque-là, et sans mesure,
 * avec « moins de mouvement » ou sur refus, seule l'image fixe du rendu DOM est là (« fixe » le jour, « nuit » la nuit).
 * Le canevas apparaît à la pose de repos, sur un rendu DOM posé, puis la lumière glisse vers la mesure : aucun saut.
 * Séparé de RetroRemote pour que la pose, qui change à chaque image pendant un geste, ne fasse rendre que lui.
 *
 * `set` : le jeu de couches de la phase (jour ou nuit) ; le canevas passe de l'un à l'autre en fondu, à la pose du
 * moment, une fois le nouveau jeu chargé. `settled` : le rendu DOM dessous est posé (nightLayers de night-mode.ts).
 */
export const RemoteRelief = memo(function RemoteRelief({ here, pressed, set, settled }: { here: HereVariant; pressed: RemoteKey | null; set: LayerSet; settled: boolean }) {
  const [drawing, setDrawing] = useState(false);
  const { pose, surface } = useTiltLight({ drawing });
  if (!surface.mount) return null;
  return <RemoteCanvas here={here} pressed={pressed} pose={pose} set={set} settled={settled} onDrawing={setDrawing} />;
});
