// Taking a video, a photo or a screenshot in the page, to attach it to a task (views/AttachBar.svelte). The browser
// does the taking (`getUserMedia`, `getDisplayMedia`, `MediaRecorder`) and asks the person itself; this file says
// beforehand whether the page may ask at all and names the file; turning a stream into a picture is the kit's.
import { policyOf, screenBlocked, type Blocked } from 'appkit-ui/capture';

export { frameOf, playing, screenFrame, stopStream, type Blocked } from 'appkit-ui/capture';

/** What is taken: a video or a photo with the camera, a picture of a screen or a window, or a recording of the microphone. */
export type Capture = 'video' | 'photo' | 'screenshot' | 'audio';

/** The folder of the task an attached file goes to (the engine's `attach` with `kind`); none: `assets/` itself. */
/** The folders of an asset by kind; `transcript` (`assets/transcripts/`) is the transcript of a meeting's call. */
export type AssetKind = 'video' | 'image' | 'screenshot' | 'audio' | 'transcript';

/** What the page has to take with; `window` in a browser, a double in a test. */
export interface MediaEnv {
  /** `navigator.mediaDevices`, or undefined where the browser has none (a page without a secure context). */
  devices: Partial<Pick<MediaDevices, 'getUserMedia' | 'getDisplayMedia'>> | undefined;
  /** Whether the policy of the page lets it use a feature (`camera`, `microphone`, `display-capture`). */
  allows: (feature: string) => boolean;
  /** Whether a video can be recorded at all (`MediaRecorder`). */
  recorder: boolean;
}

/**
 * Whether `kind` can be started in `env`, and why not. A video and a photo need the camera, a screenshot the capture
 * of the display. `null` means the page may ask; the person can still say no, and there may be no camera.
 */
export function captureBlocked(kind: Capture, env: MediaEnv): Blocked | null {
  if (kind === 'screenshot') return screenBlocked(env);
  if (typeof env.devices?.getUserMedia !== 'function') return 'unsupported';
  if ((kind === 'video' || kind === 'audio') && !env.recorder) return 'unsupported';
  return env.allows(kind === 'audio' ? 'microphone' : 'camera') ? null : 'policy';
}

/** The environment of this page (`policyOf`: a browser that cannot be asked about its policy is taken to allow). */
export function mediaEnv(): MediaEnv {
  // No document: the component is drawn outside a browser (a test that renders it to text); nothing can be taken there.
  return {
    devices: typeof navigator === 'undefined' ? undefined : navigator.mediaDevices,
    allows: policyOf(typeof document === 'undefined' ? {} : document),
    recorder: typeof MediaRecorder === 'function',
  };
}

/** The formats a video is recorded in, best first; the browser takes the first it can. */
export const VIDEO_TYPES = ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm', 'video/mp4'] as const;

/** The format to record in and the ending of its file; an empty type leaves the choice to the browser (`webm`). */
export function videoFormat(supported: (type: string) => boolean): { type: string; ext: string } {
  const type = VIDEO_TYPES.find((candidate) => supported(candidate)) ?? '';
  return { type, ext: type.startsWith('video/mp4') ? 'mp4' : 'webm' };
}

/** The formats a recording of the microphone is made in, best first; the browser takes the first it can. */
export const AUDIO_TYPES = ['audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus', 'audio/mp4'] as const;

/** The format to record sound in and the ending of its file; an empty type leaves the choice to the browser (`webm`). */
export function audioFormat(supported: (type: string) => boolean): { type: string; ext: string } {
  const type = AUDIO_TYPES.find((candidate) => supported(candidate)) ?? '';
  return { type, ext: audioExt(type) };
}

/** The ending of a recorded sound by the type the recorder made (it may differ from the one asked for). */
export function audioExt(type: string): string {
  return type.startsWith('audio/mp4') ? 'm4a' : type.startsWith('audio/ogg') ? 'ogg' : 'webm';
}

/** The microphone alone, for a recording of sound. */
export function openMicrophone(devices: Pick<MediaDevices, 'getUserMedia'>): Promise<MediaStream> {
  return devices.getUserMedia({ audio: true, video: false });
}

const two = (n: number): string => String(n).padStart(2, '0');

/** The name of a file that was taken at `at` (the time of this computer): `video-20261114-153012.webm`. */
export function captureName(kind: Capture, ext: string, at: Date): string {
  const day = `${at.getFullYear()}${two(at.getMonth() + 1)}${two(at.getDate())}`;
  const time = `${two(at.getHours())}${two(at.getMinutes())}${two(at.getSeconds())}`;
  return `${kind}-${day}-${time}.${ext}`;
}

/** The folder a file somebody chose or dropped goes to, by what the browser says it is; none for anything else. */
export function kindOfFile(file: { type: string }): AssetKind | undefined {
  if (file.type.startsWith('video/')) return 'video';
  if (file.type.startsWith('image/')) return 'image';
  // a recording or a dictation (a meeting's, a task's): `assets/audio/`
  if (file.type.startsWith('audio/')) return 'audio';
  return undefined;
}

/** The folder a taken file goes to: a photo is an image, a recording of the microphone a sound (`assets/audio/`). */
export function kindOf(kind: Capture): AssetKind {
  return kind === 'photo' ? 'image' : kind;
}

/**
 * What a failed start is told as: the person or the system said no (`denied`), there is no camera (`no_device`), the
 * person closed the choice of the screen (`cancelled`: a screenshot only, nothing to tell), the browser found no screen or
 * window to show (`no_screen`: a screenshot asks for no camera), or something else.
 */
export function captureFailure(kind: Capture, error: unknown): 'denied' | 'no_device' | 'no_screen' | 'cancelled' | 'failed' {
  const name = error instanceof Error ? error.name : '';
  if (name === 'NotAllowedError' || name === 'SecurityError') return kind === 'screenshot' ? 'cancelled' : 'denied';
  if (name === 'NotFoundError' || name === 'OverconstrainedError') return kind === 'screenshot' ? 'no_screen' : 'no_device';
  if (name === 'AbortError') return 'cancelled';
  return 'failed';
}

/**
 * The camera, with the sound when `sound`. When the camera with the microphone is refused (the microphone is blocked
 * while the camera is allowed, or there is none), it is asked once more without sound: a video without sound is
 * better than none. What the camera alone is refused is the error then.
 */
export async function openCamera(devices: Pick<MediaDevices, 'getUserMedia'>, sound: boolean): Promise<MediaStream> {
  if (!sound) return devices.getUserMedia({ video: true, audio: false });
  try {
    return await devices.getUserMedia({ video: true, audio: true });
  } catch (error) {
    const why = captureFailure('video', error);
    if (why !== 'no_device' && why !== 'denied') throw error;
    return devices.getUserMedia({ video: true, audio: false });
  }
}

/** A file that was taken for `task` and is not attached yet. */
export interface Taken {
  task: string;
  file: File;
  kind: Capture;
}

/** What the keeper needs of the page: its upload, and whether one runs. */
export interface CaptureHost {
  uploading: string | null;
  attachFile(id: string, file: File, kind?: AssetKind): Promise<boolean>;
}

/**
 * Hands what was taken to the upload; what is not attached (another upload runs, the disk is full, the hub is gone)
 * comes back to be kept: a recording is not taken again as easily as a file is chosen again. The page offers it to be
 * sent again or saved on this computer until it is attached or discarded. `null`: attached.
 */
export async function handOver(host: CaptureHost, taken: Taken): Promise<Taken | null> {
  if (host.uploading !== null) return taken;
  return (await host.attachFile(taken.task, taken.file, kindOf(taken.kind))) ? null : taken;
}

/**
 * What is kept after `sent` went to the upload and `back` came back of it: `sent` leaves the list (attached, or kept
 * anew as `back`), every other recording that was kept stays. A capture that attaches does not take an earlier one
 * that is still waiting with it.
 */
export function keepAfter(kept: readonly Taken[], sent: Taken, back: Taken | null): Taken[] {
  const rest = kept.filter((k) => k.file !== sent.file);
  return back === null ? rest : [...rest, back];
}
