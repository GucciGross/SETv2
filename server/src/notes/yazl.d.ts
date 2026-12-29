// Only the lazy, stream-backed part of the ZIP writer is needed here.
declare module 'yazl' {
  import { EventEmitter } from 'node:events';
  import { Readable } from 'node:stream';
  export class ZipFile extends EventEmitter {
    outputStream: Readable;
    addReadStreamLazy(
      name: string,
      options: { compress: boolean },
      open: (callback: (error: Error | null, stream?: Readable) => void) => void,
    ): void;
    end(): void;
  }
}
