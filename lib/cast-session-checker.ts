import { getFinishedCastSessions } from "./cast-sessions";
import { db } from "./db";
import { completeCastRental } from "./cast-completion";

const CHECK_INTERVAL_MS = 60_000; // 60 seconds

let intervalHandle: ReturnType<typeof setInterval> | null = null;

// Rien n'est envoyé au visiteur à la fin d'un Cast (décision du 30/11/2026 : aucune notification par les serveurs
// de Google, d'Apple ou de Mozilla) : le serveur note seulement la location vue et clôt la séance.
function checkExpiredSessions(): void {
  const sessions = getFinishedCastSessions();

  for (const session of sessions) {
    // La location d'abord : un visiteur qui a fermé l'application retrouve son film noté vu
    // (spec 2026-11-17-cast-suivi-serveur).
    try {
      completeCastRental(db, session);
      // Séance menée à son terme : on la clôt ici, sinon elle resterait « ouverte » à jamais et le
      // prochain envoi de position du téléphone la mettrait à jour au lieu d'en ouvrir une nouvelle.
      db.prepare("UPDATE cast_sessions SET ended = 1 WHERE id = ?").run(session.id);
    } catch {
      // Ni location notée ni séance close : la séance est rejouée au passage suivant.
      continue;
    }
  }
}

export function startCastSessionChecker(): void {
  if (intervalHandle) return;

  intervalHandle = setInterval(() => {
    try {
      checkExpiredSessions();
    } catch {
      /* base indisponible : on réessaie au passage suivant */
    }
  }, CHECK_INTERVAL_MS);

  // Run once immediately
  try {
    checkExpiredSessions();
  } catch {
    /* idem */
  }
}
