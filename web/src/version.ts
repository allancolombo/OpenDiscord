/** Versão do build (scripts/version.mjs, injetada pelo Vite). */
declare const __APP_VERSION__: { version: string; commit: string; dirty: boolean; builtAt: string };

export const APP_VERSION = __APP_VERSION__;
