// Classical museum background audio manager:
// Plays admin-configured audio URL (Google Drive MP3/WAV/OGG) or synthesizes
// a warm, dignified classical museum ambient chord progression via Web Audio API.

class MuseumAudioController {
  private audioEl: HTMLAudioElement | null = null;
  private audioCtx: AudioContext | null = null;
  private synthTimer: number | null = null;
  private masterGain: GainNode | null = null;
  private isPlaying = false;
  private currentUrl = '';

  public getPlaying(): boolean {
    return this.isPlaying;
  }

  public setSourceUrl(url: string) {
    if (this.currentUrl === url) return;
    const wasPlaying = this.isPlaying;
    this.stop();
    this.currentUrl = url;
    if (wasPlaying) {
      void this.play(url);
    }
  }

  public async toggle(url: string): Promise<boolean> {
    if (this.isPlaying) {
      this.stop();
      return false;
    }
    await this.play(url);
    return this.isPlaying;
  }

  public async play(url: string): Promise<void> {
    this.stop();
    this.currentUrl = url;

    if (url.trim().length > 0) {
      try {
        const audio = new Audio(url);
        audio.loop = true;
        audio.volume = 0.35;
        await audio.play();
        this.audioEl = audio;
        this.isPlaying = true;
        return;
      } catch (err) {
        console.warn('Could not play external audio URL, falling back to ambient synth:', err);
      }
    }

    this.startClassicalSynth();
  }

  private startClassicalSynth() {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;

    const ctx = new AudioCtx();
    const master = ctx.createGain();
    master.gain.value = 0.08;
    master.connect(ctx.destination);

    this.audioCtx = ctx;
    this.masterGain = master;
    this.isPlaying = true;

    // Warm classical D-minor / F-major chamber progressions
    const chords = [
      [146.83, 220.0, 261.63, 349.23], // Dm7
      [130.81, 196.0, 246.94, 329.63], // Cmaj7
      [116.54, 174.61, 220.0, 293.66], // Bbmaj7
      [110.0, 164.81, 220.0, 277.18],  // A7
    ];
    let step = 0;

    const playChord = () => {
      if (!this.audioCtx || !this.masterGain || !this.isPlaying) return;
      const now = this.audioCtx.currentTime;
      const freqs = chords[step % chords.length];
      step += 1;

      for (const freq of freqs) {
        const osc = this.audioCtx.createOscillator();
        const filter = this.audioCtx.createBiquadFilter();
        const noteGain = this.audioCtx.createGain();

        osc.type = 'triangle';
        osc.frequency.setValueAtTime(freq, now);

        filter.type = 'lowpass';
        filter.frequency.setValueAtTime(620, now);

        noteGain.gain.setValueAtTime(0.0001, now);
        noteGain.gain.linearRampToValueAtTime(0.22, now + 1.4);
        noteGain.gain.exponentialRampToValueAtTime(0.001, now + 5.2);

        osc.connect(filter);
        filter.connect(noteGain);
        noteGain.connect(this.masterGain);

        osc.start(now);
        osc.stop(now + 5.4);
      }
    };

    playChord();
    this.synthTimer = window.setInterval(playChord, 5000);
  }

  public stop() {
    this.isPlaying = false;
    if (this.audioEl) {
      this.audioEl.pause();
      this.audioEl.src = '';
      this.audioEl = null;
    }
    if (this.synthTimer !== null) {
      clearInterval(this.synthTimer);
      this.synthTimer = null;
    }
    if (this.audioCtx) {
      void this.audioCtx.close();
      this.audioCtx = null;
      this.masterGain = null;
    }
  }
}

export const museumAudio = new MuseumAudioController();
