import { useUIStore } from '@/store/uiStore';

/** Plays short sounds without the delay that starting an audio element has. */
class SoundBoard {
  private context: AudioContext | null = null;
  private readonly sounds = new Map<string, Promise<AudioBuffer | null>>();

  public async play(name: string, volume: number): Promise<void> {
    const { soundEnabled, soundVolume } = useUIStore.getState();
    if (!soundEnabled || soundVolume === 0) return;
    this.context ??= new AudioContext();
    const { context } = this;
    // Browsers only allow sound after the first click
    if (context.state === 'suspended') void context.resume();
    const sound = await this.load(context, name);
    if (!sound || context.state !== 'running') return;
    const source = new AudioBufferSourceNode(context, { buffer: sound });
    source
      .connect(new GainNode(context, { gain: volume * soundVolume }))
      .connect(context.destination);
    source.start();
  }

  private load(context: AudioContext, name: string): Promise<AudioBuffer | null> {
    let sound = this.sounds.get(name);
    if (!sound) {
      sound = fetch(`/audio/ui/${name}.mp3`)
        .then((response) => response.arrayBuffer())
        .then((data) => context.decodeAudioData(data))
        .catch(() => null);
      this.sounds.set(name, sound);
    }
    return sound;
  }
}

const board = new SoundBoard();

/** Play a file from public/audio/ui, in and outside of a match. */
export function playInterfaceSound(name: string, volume = 0.5): void {
  void board.play(name, volume);
}
