'use client';

import { memo, useEffect, useLayoutEffect, useRef, useState } from 'react';
import suivi from '../../../../public/telecommande/suivi.json';
import { LIGHT_LAYERS, fadeLevel, fadesMoving, firstLayerRefusal, lightWeights, pressFades, weightsMoved } from './remote-light';
import type { KeyFades, LightWeights, TiltPose } from './remote-light';
import type { HereVariant, RemoteKey, RemoteRect } from './remote-logic';
import { useTiltLight } from './useTiltLight';
import styles from './RetroRemote.module.css';

// La lumière du jour de la télécommande (docs/superpowers/specs/2026-12-15-telecommande-retro-design.md, § 8 bis) : un
// petit canevas WebGL nu (sans R3F ni three, comme la devanture ExteriorScene.ts est sans R3F) qui additionne les couches
// de lumière rendues dans Blender EN LUMIÈRE LINÉAIRE — un mélange en CSS additionnerait des valeurs encodées en sRGB et
// fausserait les demi-teintes. Chaque couche est lue en sRGB et ramenée en linéaire dans le shader, pondérée
// (lightWeights, le modèle de tools/telecommande/sorties.py), puis la somme repasse en sRGB écrêtée à 1 : la vue
// « Standard » de Blender, sur laquelle les teintes ont été réglées. À la pose de repos, le canevas redonne l'image
// « fixe ».
//
// Le canevas a la taille de l'image (pixels du suivi) et se pose dans la plaque de RetroRemote, par-dessus la photo
// fixe et les touches DOM, sous les voyants, la diode, l'afficheur et les zones d'appui. Il peint aussi la touche
// enfoncée : son rectangle `repeint` pris dans les couches « enfoncée » (la variante de TÉLÉPHONE sur son rectangle),
// en fondu. Il reste caché tant qu'il n'a rien dessiné ; sans WebGL, faute d'images, ou à la perte du contexte, il se
// cache et le rendu DOM dessous reprend (repli à la pose de repos). Il ne redessine que si les poids ou une touche ont
// changé : au repos, aucune image n'est dessinée.
//
// Il n'existe qu'avec une vraie inclinaison (RemoteDayLight, en bas) : ~74 Mo de textures et 483 Ko de couches ne se
// justifient que si la lumière bouge. Sur un PC sans gyroscope, avec « moins de mouvement » ou sur refus, rien n'est
// monté ni chargé : l'image fixe du rendu DOM est la pose de repos. La nuit posée, il est démonté (pas de relief la
// nuit, night-mode.ts) ; pendant le fondu entre le jour et la nuit, il reste tel quel sous la paire de nuit.

const [W, H] = suivi.taille;
const FULL: RemoteRect = { x: 0, y: 0, l: W, h: H };
const PHONE: RemoteRect = suivi.varianteTelephone;

type KeyState = 'releve' | 'enfonce';
type LayerUrls = Record<KeyState, string[]>;

/** Les adresses des couches du jour, dans l'ordre de LIGHT_LAYERS : l'image entière et la variante de TÉLÉPHONE. */
function dayLayerUrls(here: HereVariant): { full: LayerUrls; phone: LayerUrls } {
  const pick = (layers: Record<(typeof LIGHT_LAYERS)[number], Record<KeyState, string>>, state: KeyState) => LIGHT_LAYERS.map((layer) => layers[layer][state]);
  const phone = suivi.images.telephone[here];
  return {
    full: { releve: pick(suivi.images.jour, 'releve'), enfonce: pick(suivi.images.jour, 'enfonce') },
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
void main() {
  vec3 light = u_weights.x * toLinear(texture2D(u_layer0, v_uv).rgb)
    + u_weights.y * toLinear(texture2D(u_layer1, v_uv).rgb)
    + u_weights.z * toLinear(texture2D(u_layer2, v_uv).rgb)
    + u_weights.w * toLinear(texture2D(u_layer3, v_uv).rgb);
  gl_FragColor = vec4(toSrgb(light), u_alpha);
}`;

type Textures = Record<KeyState, WebGLTexture[]>;
interface DayResources {
  program: WebGLProgram;
  buffer: WebGLBuffer;
  corner: number;
  full: Textures;
  phone: Textures;
  dst: WebGLUniformLocation | null;
  src: WebGLUniformLocation | null;
  weights: WebGLUniformLocation | null;
  alpha: WebGLUniformLocation | null;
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
async function loadAll(urls: string[]): Promise<ImageBitmap[]> {
  const settled = await Promise.allSettled(urls.map(loadBitmap));
  const bitmaps = settled.flatMap((s) => (s.status === 'fulfilled' ? [s.value] : []));
  if (bitmaps.length === urls.length) return bitmaps;
  for (const bitmap of bitmaps) bitmap.close();
  throw new Error(`couches du jour incomplètes (${urls.length - bitmaps.length} sur ${urls.length}) ; première : ${firstLayerRefusal(urls, settled)}`);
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

/** Programme, quadrilatère et les seize textures (quatre couches × relevée/enfoncée × image entière/variante). */
async function setup(gl: WebGLRenderingContext, urls: ReturnType<typeof dayLayerUrls>): Promise<DayResources> {
  const program = gl.createProgram();
  const buffer = gl.createBuffer();
  if (!program || !buffer) throw new Error('programme impossible à créer');
  gl.attachShader(program, compile(gl, gl.VERTEX_SHADER, VERTEX));
  gl.attachShader(program, compile(gl, gl.FRAGMENT_SHADER, FRAGMENT));
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(`édition des liens refusée : ${gl.getProgramInfoLog(program) || '(journal vide)'}`);

  const order = [urls.full.releve, urls.full.enfonce, urls.phone.releve, urls.phone.enfonce];
  const bitmaps = await loadAll(order.flat());
  if (gl.isContextLost()) {
    for (const bitmap of bitmaps) bitmap.close();
    throw new Error('contexte perdu pendant le chargement');
  }
  const textures = bitmaps.map((bitmap) => {
    const texture = upload(gl, bitmap);
    bitmap.close();
    return texture;
  });
  const n = LIGHT_LAYERS.length;
  const group = (i: number) => textures.slice(i * n, (i + 1) * n);

  // Les uniformes fixes vivent dans le programme ; le reste de l'état est lié à chaque dessin (bind).
  gl.useProgram(program);
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]), gl.STATIC_DRAW);
  gl.uniform2f(gl.getUniformLocation(program, 'u_size'), W, H);
  for (let i = 0; i < n; i++) gl.uniform1i(gl.getUniformLocation(program, `u_layer${i}`), i);

  return {
    program,
    buffer,
    corner: gl.getAttribLocation(program, 'a_corner'),
    full: { releve: group(0), enfonce: group(1) },
    phone: { releve: group(2), enfonce: group(3) },
    dst: gl.getUniformLocation(program, 'u_dst'),
    src: gl.getUniformLocation(program, 'u_src'),
    weights: gl.getUniformLocation(program, 'u_weights'),
    alpha: gl.getUniformLocation(program, 'u_alpha'),
  };
}

/**
 * L'état du contexte, posé à chaque dessin : un contexte rendu, ou deux chargements croisés sur le même canevas
 * (double montage de React en développement), ne laissent jamais un programme ou un tampon d'un autre chargement.
 */
function bind(gl: WebGLRenderingContext, r: DayResources): void {
  gl.useProgram(r.program);
  gl.bindBuffer(gl.ARRAY_BUFFER, r.buffer);
  gl.enableVertexAttribArray(r.corner);
  gl.vertexAttribPointer(r.corner, 2, gl.FLOAT, false, 0, 0);
  gl.viewport(0, 0, W, H);
  gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
}

function release(gl: WebGLRenderingContext, r: DayResources): void {
  for (const texture of [...r.full.releve, ...r.full.enfonce, ...r.phone.releve, ...r.phone.enfonce]) gl.deleteTexture(texture);
  gl.deleteBuffer(r.buffer);
  gl.deleteProgram(r.program);
}

interface DayCanvas {
  setPose: (pose: TiltPose) => void;
  setPressed: (key: RemoteKey | null) => void;
  dispose: () => void;
}

/**
 * Le canevas du jour, hors de React : chargement, dessin à la demande (une image d'animation au plus par changement,
 * puis tant qu'un fondu de touche est en route), perte et retour du contexte. `onReady` dit si le canevas montre la
 * télécommande (vrai à sa première image dessinée, faux à la perte du contexte).
 */
function createDayCanvas(
  canvas: HTMLCanvasElement,
  i: { here: HereVariant; pose: TiltPose; pressed: RemoteKey | null; onReady: (ready: boolean) => void },
): DayCanvas {
  const gl = canvas.getContext('webgl', {
    alpha: false, antialias: false, depth: false, stencil: false, premultipliedAlpha: false, preserveDrawingBuffer: false,
  });
  if (gl === null) {
    // Repli silencieux pour le visiteur (l'image fixe reste), mais une fonction absente se dit en console.
    console.warn('[télécommande] lumière du jour indisponible (WebGL refusé par le navigateur), image fixe');
    return { setPose: () => {}, setPressed: () => {}, dispose: () => {} };
  }

  const urls = dayLayerUrls(i.here);
  let resources: DayResources | null = null;
  let weights: LightWeights = lightWeights(i.pose);
  let drawn: LightWeights | null = null;
  let fades: KeyFades = pressFades({}, i.pressed, performance.now());
  let frame = 0;
  let shown = false;
  let disposed = false;
  // Un chargement relancé (contexte rendu) rend caduc le précédent.
  let generation = 0;

  const show = (on: boolean) => {
    if (shown === on) return;
    shown = on;
    canvas.style.visibility = on ? 'visible' : '';
    i.onReady(on);
  };

  const rect = (r: DayResources, dst: RemoteRect, src: RemoteRect, textures: WebGLTexture[], alpha: number) => {
    gl.uniform4f(r.dst, dst.x, dst.y, dst.l, dst.h);
    gl.uniform4f(r.src, src.x, src.y, src.l, src.h);
    gl.uniform1f(r.alpha, alpha);
    textures.forEach((texture, unit) => {
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.bindTexture(gl.TEXTURE_2D, texture);
    });
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  };

  const draw = (now: number) => {
    frame = 0;
    const r = resources;
    if (r === null || gl.isContextLost()) return;
    bind(gl, r);
    gl.uniform4f(r.weights, ...(LIGHT_LAYERS.map((layer) => weights[layer]) as [number, number, number, number]));
    gl.disable(gl.BLEND);
    rect(r, FULL, FULL, r.full.releve, 1);
    rect(r, PHONE, PHONE, r.phone.releve, 1);
    // La touche enfoncée : son rectangle des couches « enfoncée », en fondu sur la relevée.
    gl.enable(gl.BLEND);
    for (const key of Object.keys(fades) as RemoteKey[]) {
      const fade = fades[key];
      const level = fade === undefined ? 0 : fadeLevel(fade, now);
      if (level <= 0) continue;
      if (key === 'telephone') rect(r, PHONE, PHONE, r.phone.enfonce, level);
      else rect(r, suivi.touches[key].repeint, FULL, r.full.enfonce, level);
    }
    drawn = weights;
    show(true);
    if (fadesMoving(fades, now)) request();
  };

  const request = () => {
    if (frame === 0 && resources !== null && !disposed) frame = requestAnimationFrame(draw);
  };

  const start = async () => {
    const mine = ++generation;
    try {
      const r = await setup(gl, urls);
      if (disposed || mine !== generation || gl.isContextLost()) {
        if (!gl.isContextLost()) release(gl, r);
        return;
      }
      resources = r;
      drawn = null;
      request();
    } catch (err) {
      // Couche introuvable, image indécodable, shader refusé, contexte perdu : le rendu DOM reste à l'écran, sans rien
      // dire au visiteur ; la console garde la raison (adresses publiques /telecommande/… et journaux du compilateur).
      console.warn('[télécommande] lumière du jour indisponible, image fixe', err);
    }
  };

  const onLost = (e: Event) => {
    // Sans preventDefault, le navigateur ne rendrait jamais le contexte.
    e.preventDefault();
    generation += 1;
    resources = null;
    cancelAnimationFrame(frame);
    frame = 0;
    show(false);
  };
  const onRestored = () => {
    void start();
  };
  canvas.addEventListener('webglcontextlost', onLost);
  canvas.addEventListener('webglcontextrestored', onRestored);
  void start();

  return {
    setPose(pose) {
      weights = lightWeights(pose);
      if (weightsMoved(drawn, weights)) request();
    },
    setPressed(key) {
      fades = pressFades(fades, key, performance.now());
      request();
    },
    dispose() {
      disposed = true;
      generation += 1;
      cancelAnimationFrame(frame);
      frame = 0;
      canvas.removeEventListener('webglcontextlost', onLost);
      canvas.removeEventListener('webglcontextrestored', onRestored);
      if (resources !== null && !gl.isContextLost()) release(gl, resources);
      resources = null;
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
  /** Vrai à la première image dessinée ; faux à la perte du contexte et au démontage. */
  onDrawing: (drawing: boolean) => void;
}

/** Les couches du jour mélangées à la pose donnée, par-dessus le rendu DOM de la télécommande. */
export const RemoteCanvas = memo(function RemoteCanvas({ here, pressed, pose, onDrawing }: RemoteCanvasProps) {
  const ref = useRef<HTMLCanvasElement>(null);
  const view = useRef<DayCanvas | null>(null);
  const latest = useRef({ pose, pressed, onDrawing });
  useLayoutEffect(() => {
    latest.current = { pose, pressed, onDrawing };
  });

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const { pose: at, pressed: down } = latest.current;
    const v = createDayCanvas(canvas, { here, pose: at, pressed: down, onReady: (on) => latest.current.onDrawing(on) });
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

  return <canvas ref={ref} className={styles.canvas} width={W} height={H} aria-hidden="true" />;
});

/**
 * La lumière du jour : écoute l'inclinaison (useTiltLight) et ne monte le canevas, donc ne charge ses couches, qu'à la
 * première mesure valable (lightSurface, arbitrage du contrôleur du 15/12). Jusque-là, et sans mesure, avec « moins de
 * mouvement » ou sur refus, seule l'image fixe du rendu DOM est là. Le canevas dessine d'abord à la pose de repos, puis
 * la lumière glisse vers la mesure : aucun saut. Séparé de RetroRemote pour que la pose, qui change à chaque image
 * pendant un geste, ne fasse rendre que lui.
 *
 * `enabled` : faux seulement la nuit posée (nightLayers de night-mode.ts), une fois le fondu fini — le canevas est alors
 * démonté, ses textures rendues, et l'inclinaison n'est plus écoutée. Au retour du jour, il revient à la pose de repos
 * (celle de l'image fixe dessous) puis glisse vers la dernière mesure, sous la nuit qui s'efface : aucun saut.
 */
export const RemoteDayLight = memo(function RemoteDayLight({ here, pressed, enabled }: { here: HereVariant; pressed: RemoteKey | null; enabled: boolean }) {
  const [drawing, setDrawing] = useState(false);
  const { pose, surface } = useTiltLight({ enabled, drawing });
  if (!surface.mount) return null;
  return <RemoteCanvas here={here} pressed={pressed} pose={pose} onDrawing={setDrawing} />;
});
