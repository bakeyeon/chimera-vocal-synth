/**
 * Where the site is served from, ending in "/": "/" on its own domain, "/chimera-vocal-synth/" on
 * GitHub Pages (vite's `base`, from CHIMERA_BASE at build). Bun's tests have no vite env: "/".
 */
export const BASE: string = (import.meta as { env?: { BASE_URL?: string } }).env?.BASE_URL ?? "/";
