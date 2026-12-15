import { useEffect, useRef, useState } from 'react';
import type { PlayerState } from '../../types';
import { vhsEffectsMode } from './vhs-effects-logic';
import styles from './VHSEffects.module.css';

interface VHSEffectsProps {
  playerState: PlayerState;
  intensity?: number;
}

const GRAIN_TILE = 256;
let grainTileUrl: string | null = null;

/** La tuile de bruit (niveaux de gris opaques, le calque en règle l'opacité) : fabriquée UNE fois pour tout le site. */
function makeGrainTile(): string {
  if (grainTileUrl) return grainTileUrl;
  const tile = document.createElement('canvas');
  tile.width = tile.height = GRAIN_TILE;
  const ctx = tile.getContext('2d');
  if (!ctx) return '';
  const image = ctx.createImageData(GRAIN_TILE, GRAIN_TILE);
  for (let i = 0; i < image.data.length; i += 4) {
    const v = Math.random() * 255;
    image.data[i] = image.data[i + 1] = image.data[i + 2] = v;
    image.data[i + 3] = 255;
  }
  ctx.putImageData(image, 0, 0);
  grainTileUrl = tile.toDataURL('image/png');
  return grainTileUrl;
}

export function VHSEffects({ playerState, intensity = 1 }: VHSEffectsProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  // Track distortion intensity for fade transition
  const distortionRef = useRef(0);
  const [tile, setTile] = useState('');
  useEffect(() => setTile(makeGrainTile()), []);
  const mode = vhsEffectsMode(playerState);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let animationId = 0;

    // Dessin des seuls effets qui bougent (lignes de suivi de la pause, barres de FF/RW) : aucune lecture de pixels.
    // La boucle s'arrête dès qu'il n'y a plus rien à dessiner (distorsion retombée à 0 hors pause / FF / RW).
    const render = () => {
      const fadeSpeed = 0.06; // ~300ms to go 0→1 at 60fps
      distortionRef.current = mode.distortion
        ? Math.min(1, distortionRef.current + fadeSpeed)
        : Math.max(0, distortionRef.current - fadeSpeed);
      const distortion = distortionRef.current;

      ctx.clearRect(0, 0, canvas.width, canvas.height);

      // Tracking lines (on pause)
      if (mode.trackingLines && distortion === 0) {
        const time = Date.now() / 100;
        for (let i = 0; i < 3; i++) {
          const y = ((time * 50 + i * 100) % canvas.height);
          ctx.fillStyle = 'rgba(255, 255, 255, 0.1)';
          ctx.fillRect(0, y, canvas.width, 2 + Math.random() * 3);
        }
      }

      // Enhanced distortion for FF/RW — with fade transition
      if (distortion > 0) {
        const time = Date.now() / 50;

        // Thick horizontal tracking bars (VHS tracking artifact)
        for (let i = 0; i < 20; i++) {
          const y = ((time * 80 + i * 50) % canvas.height);
          ctx.fillStyle = `rgba(255, 255, 255, ${(0.05 + Math.random() * 0.1) * distortion})`;
          ctx.fillRect(0, y, canvas.width, 2 + Math.random() * 8);
        }

        // Color fringing (horizontal cyan/magenta shift)
        ctx.fillStyle = `rgba(0, 255, 255, ${0.03 * distortion})`;
        ctx.fillRect(Math.random() * 20, 0, canvas.width, canvas.height);
        ctx.fillStyle = `rgba(255, 0, 255, ${0.02 * distortion})`;
        ctx.fillRect(-(Math.random() * 15), 0, canvas.width, canvas.height);

        // Horizontal displacement bars (sections of image shifted)
        for (let i = 0; i < 5; i++) {
          const y = Math.random() * canvas.height;
          const h = 1 + Math.random() * 4;
          const shift = (Math.random() - 0.5) * 20 * distortion;
          ctx.fillStyle = `rgba(255, 255, 255, ${0.04 * distortion})`;
          ctx.fillRect(shift, y, canvas.width, h);
        }
      }

      if (mode.loop || distortionRef.current > 0) animationId = requestAnimationFrame(render);
    };

    // Page cachée : la boucle s'arrête (rien n'est vu) et reprend au retour.
    const onVisibility = () => {
      cancelAnimationFrame(animationId);
      if (document.visibilityState === 'hidden') return;
      if (mode.loop || distortionRef.current > 0) animationId = requestAnimationFrame(render);
    };
    document.addEventListener('visibilitychange', onVisibility);

    if (document.visibilityState !== 'hidden' && (mode.loop || distortionRef.current > 0)) render();
    else ctx.clearRect(0, 0, canvas.width, canvas.height);

    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      cancelAnimationFrame(animationId);
    };
  }, [mode.loop, mode.trackingLines, mode.distortion]);

  return (
    <div className={styles.overlay} style={intensity === 1 ? undefined : { opacity: 0.7 * intensity }}>
      <div className={styles.scanlines} />
      <div
        className={styles.grain}
        style={{ opacity: mode.grainOpacity, backgroundImage: tile ? `url(${tile})` : undefined }}
      />
      <canvas ref={canvasRef} className={styles.canvas} width={1920} height={1080} />
    </div>
  );
}
