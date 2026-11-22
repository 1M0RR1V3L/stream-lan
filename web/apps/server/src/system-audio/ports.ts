export type MaybePromise<T> = T | Promise<T>;

export interface SystemAudioCapture {
  start: () => MaybePromise<void>;
  stop: () => MaybePromise<void>;
}

export interface LoopbackHandle {
  isAlive: () => boolean;
  stop: () => MaybePromise<void>;
}

export interface PipeWireBackend {
  cleanupPulseModules: () => MaybePromise<void>;
  createLink: (outputPortId: number, inputPortId: number) => MaybePromise<void>;
  destroyObject: (objectId: number) => MaybePromise<void>;
  dump: () => MaybePromise<string>;
  isAvailable: () => MaybePromise<boolean>;
  removeLink: (linkId: number) => MaybePromise<void>;
  spawnLoopback: () => MaybePromise<LoopbackHandle>;
}
