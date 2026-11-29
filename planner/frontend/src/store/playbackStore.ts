/**
 * Route rehearsal playback state (map tab). Session-only — nothing here is
 * saved or shared; each viewer scrubs their own timeline.
 */
import { create } from 'zustand';

export const PLAYBACK_RATES = [1, 10, 30, 60, 120, 300] as const;

interface PlaybackState {
  open: boolean;
  playing: boolean;
  /** Mission time, seconds since mission start. */
  t: number;
  /** Mission seconds per real second. */
  rate: number;
  openAt: (t: number) => void;
  close: () => void;
  setT: (t: number) => void;
  setPlaying: (p: boolean) => void;
  setRate: (r: number) => void;
}

export const usePlaybackStore = create<PlaybackState>((set) => ({
  open: false,
  playing: false,
  t: 0,
  rate: 60,
  openAt: (t) => set({ open: true, playing: false, t }),
  close: () => set({ open: false, playing: false }),
  setT: (t) => set({ t }),
  setPlaying: (playing) => set({ playing }),
  setRate: (rate) => set({ rate }),
}));
