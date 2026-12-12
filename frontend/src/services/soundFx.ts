export class SoundFxService {
  private ctx: AudioContext | null = null;
  private muted = false;

  constructor() {
    try {
      this.muted = localStorage.getItem("workspace_town_sfx_muted") === "1";
    } catch {
      this.muted = false;
    }
  }

  isMuted(): boolean {
    return this.muted;
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    try {
      localStorage.setItem("workspace_town_sfx_muted", muted ? "1" : "0");
    } catch {
      // ignore
    }
  }

  toggleMuted(): boolean {
    this.setMuted(!this.muted);
    return this.muted;
  }

  playClockIn(): void {
    this.playNotes([523.25, 659.25, 783.99], 0.08, 0.14, "sine");
  }

  playClockOut(): void {
    this.playNotes([659.25, 523.25, 392.0], 0.09, 0.16, "triangle");
  }

  playLunch(): void {
    this.playNotes([440, 554.37], 0.1, 0.14, "sine");
  }

  playZoneChange(): void {
    this.playNotes([587.33, 698.46], 0.05, 0.08, "sine", 0.04);
  }

  playChatPing(): void {
    this.playNotes([880], 0.06, 0.08, "sine", 0.035);
  }

  playEmote(): void {
    this.playNotes([659.25, 880], 0.05, 0.09, "sine", 0.04);
  }

  playFootstep(): void {
    const jitter = 0.88 + Math.random() * 0.24;
    this.playNotes([165 * jitter], 0.02, 0.045, "triangle", 0.014);
  }

  playInteract(): void {
    this.playNotes([523.25, 783.99], 0.045, 0.1, "sine", 0.045);
  }

  playToggle(): void {
    this.playNotes([622.25], 0.03, 0.06, "sine", 0.035);
  }

  private ensureContext(): AudioContext | null {
    if (this.muted) return null;
    if (typeof window === "undefined") return null;
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext })
        .webkitAudioContext;
    if (!AudioCtx) return null;
    if (!this.ctx) {
      try {
        this.ctx = new AudioCtx();
      } catch {
        return null;
      }
    }
    if (this.ctx.state === "suspended") {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  private playNotes(
    freqs: number[],
    stepSec: number,
    durationSec: number,
    type: OscillatorType,
    peakGain = 0.06
  ): void {
    const ctx = this.ensureContext();
    if (!ctx) return;

    const now = ctx.currentTime;
    freqs.forEach((freq, idx) => {
      const start = now + idx * stepSec;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, start);

      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.exponentialRampToValueAtTime(peakGain, start + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + durationSec);

      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(start);
      osc.stop(start + durationSec + 0.02);
    });
  }
}
