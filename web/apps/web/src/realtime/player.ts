export interface PlayerState {
  aspectRatio: number | undefined;
  muted: boolean;
  volume: number;
  pictureInPicture: boolean;
}

const initialPlayer: PlayerState = {
  aspectRatio: undefined,
  muted: true,
  pictureInPicture: false,
  volume: 1,
};

function videoAspect(video: HTMLVideoElement): number | undefined {
  return video.videoWidth > 0 && video.videoHeight > 0
    ? video.videoWidth / video.videoHeight
    : undefined;
}

function ignore() {
  // `play()` rejects when a newer stream interrupts it, and the newer one plays instead.
}

export function toggleFullscreen(frame: HTMLElement | null) {
  if (document.fullscreenElement === null) {
    frame?.requestFullscreen().catch(ignore);
  } else {
    document.exitFullscreen().catch(ignore);
  }
}

/** Wraps the viewer's <video>: it owns the element's state, React only reads it. */
export class Player {
  #state = initialPlayer;
  readonly #listeners = new Set<() => void>();
  #video: HTMLVideoElement | undefined;
  #stream: MediaStream | undefined;

  readonly subscribe = (listener: () => void) => {
    this.#listeners.add(listener);

    return () => {
      this.#listeners.delete(listener);
    };
  };

  readonly getSnapshot = () => this.#state;

  /** Ref callback. Autoplay starts muted because browsers block sound until a click. */
  readonly attach = (video: HTMLVideoElement | null) =>
    video === null ? undefined : this.#bind(video);

  show(stream: MediaStream | undefined) {
    this.#stream = stream;
    this.#play();
  }

  unmute() {
    if (this.#video !== undefined) {
      this.#video.muted = false;
      this.#video.volume = Math.max(this.#video.volume, 0.1);
    }
  }

  setVolume(volume: number) {
    if (this.#video !== undefined) {
      this.#video.volume = volume;
      this.#video.muted = volume === 0;
    }
  }

  togglePictureInPicture() {
    if (document.pictureInPictureElement === null) {
      this.#video?.requestPictureInPicture().catch(ignore);
    } else {
      document.exitPictureInPicture().catch(ignore);
    }
  }

  #bind(video: HTMLVideoElement) {
    const sync = () => {
      this.#update({
        aspectRatio: videoAspect(video),
        muted: video.muted,
        pictureInPicture: document.pictureInPictureElement === video,
        volume: video.volume,
      });
    };

    const events = [
      "volumechange",
      "enterpictureinpicture",
      "leavepictureinpicture",
      "loadedmetadata",
      "resize",
      "emptied",
    ];

    video.muted = true;
    this.#video = video;
    this.#play();

    for (const event of events) {
      video.addEventListener(event, sync);
    }

    return () => {
      for (const event of events) {
        video.removeEventListener(event, sync);
      }

      this.#video = undefined;
    };
  }

  #play() {
    const video = this.#video;

    if (video !== undefined && video.srcObject !== (this.#stream ?? null)) {
      video.srcObject = this.#stream ?? null;

      if (this.#stream === undefined) {
        this.#update({ aspectRatio: undefined });
      }

      video.play().catch(ignore);
    }
  }

  #update(patch: Partial<PlayerState>) {
    this.#state = { ...this.#state, ...patch };

    for (const listener of this.#listeners) {
      listener();
    }
  }
}
