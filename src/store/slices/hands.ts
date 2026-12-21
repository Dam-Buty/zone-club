import type { StateCreator } from 'zustand'
import api from '../../api'
import type { VideoClubState } from '../index'
import { parseHandTone } from '../../utils/hand-tones'
import type { HandTone } from '../../utils/hand-tones'

// Tranche « Mains » du magasin : la teinte de peau des mains du visiteur, l'une des six de `HAND_TONES`. Le serveur la
// tient (colonne du compte) : `fetchMe` la lit, `setHandTone` la change, rien ne la garde sur l'appareil.

export interface HandsSlice {
  /** La teinte des mains du compte ; null = pas encore choisie (ou visiteur non connecté). Jamais persistée. */
  handTone: HandTone | null
  /**
   * Le choix de la teinte. Le magasin ne l'écrit qu'après le oui du serveur — vrai alors ; faux sur un refus, une
   * panne, ou un compte changé pendant l'appel (rien n'est écrit).
   */
  setHandTone: (tone: HandTone) => Promise<boolean>
}

export const createHandsSlice: StateCreator<VideoClubState, [['zustand/persist', unknown]], [], HandsSlice> = (set, get) => ({
  handTone: null,

  setHandTone: async (tone) => {
    // Le compte qui choisit : une réponse revenue après une déconnexion n'écrit rien chez le visiteur suivant.
    const account = get().authUser?.id ?? null
    try {
      const { hand_tone } = await api.me.setHandTone(tone)
      if ((get().authUser?.id ?? null) !== account) return false
      set({ handTone: parseHandTone(hand_tone) })
      return true
    } catch {
      return false
    }
  },
})
