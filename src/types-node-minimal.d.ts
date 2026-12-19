declare module 'node:fs' {
  export interface Dirent {
    name: string;
    isDirectory(): boolean;
    isFile(): boolean;
  }
  export interface Stats {
    isDirectory(): boolean;
    isFile(): boolean;
    size: number;
  }
  export function existsSync(path: string): boolean;
  export function statSync(path: string): Stats;
  export function readdirSync(path: string, options: { withFileTypes: true }): Dirent[];
  export function readFileSync(path: string): Uint8Array;
  export function readFileSync(path: string, encoding: 'utf-8'): string;
  export function writeFileSync(path: string, data: string, encoding: 'utf-8'): void;
  export function mkdirSync(path: string, options?: { recursive?: boolean }): void;
}

declare module 'node:path' {
  export function resolve(...paths: string[]): string;
  export function relative(from: string, to: string): string;
  export function dirname(path: string): string;
  export function join(...paths: string[]): string;
  export function basename(path: string): string;
  export function extname(path: string): string;
  export const sep: string;
}

declare module 'node:url' {
  export function pathToFileURL(path: string): URL;
}

declare module 'node:module' {
  export function createRequire(url: string | URL): { resolve(id: string): string };
}

interface ParityNodeProcess {
  argv: string[];
  exitCode?: number;
  cwd(): string;
  versions?: { node?: string };
  stdout: { write(chunk: string): boolean };
  stderr: { write(chunk: string): boolean };
  env?: Record<string, string | undefined>;
}

declare const process: ParityNodeProcess;
