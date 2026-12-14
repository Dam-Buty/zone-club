// Une zone qui défile se signale comme la rubrique de la fiche (KioskDetail) : un triangle sous la zone, tant qu'il
// reste du contenu en dessous. Le triangle est le `::after` du cadre (`.kScrollFrame` de KioskQuiz.module.css) ; l'état
// est écrit sur le cadre (`data-more`), sans état React, pour suivre le défilement sans rendu.
//
// La zone peut disparaître et revenir (le panneau « Crédits insuffisants » cède la place à l'écran du quiz, puis
// revient) : elle est suivie par une ref de rappel, et l'observation se repose sur chaque nouvel élément.
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';

export function useMoreBelow(): {
  frameRef: RefObject<HTMLDivElement | null>;
  scrollRef: (node: HTMLDivElement | null) => void;
} {
  const frameRef = useRef<HTMLDivElement | null>(null);
  const scrollNode = useRef<HTMLDivElement | null>(null);
  const [scroller, setScroller] = useState<HTMLDivElement | null>(null);

  const sync = useCallback(() => {
    const el = scrollNode.current;
    const frame = frameRef.current;
    if (el && frame) frame.dataset.more = String(el.scrollHeight - el.scrollTop - el.clientHeight > 2);
  }, []);

  const scrollRef = useCallback((node: HTMLDivElement | null) => {
    scrollNode.current = node;
    setScroller(node);
  }, []);

  // Après chaque rendu : le contenu change quand une réponse du serveur arrive.
  useLayoutEffect(sync);

  // Le défilement, et les changements de taille (la zone, ou ses lignes quand une police arrive).
  useEffect(() => {
    if (!scroller) return;
    const observer = new ResizeObserver(sync);
    observer.observe(scroller);
    for (const child of Array.from(scroller.children)) observer.observe(child);
    scroller.addEventListener('scroll', sync, { passive: true });
    return () => {
      observer.disconnect();
      scroller.removeEventListener('scroll', sync);
    };
  }, [scroller, sync]);

  return { frameRef, scrollRef };
}
