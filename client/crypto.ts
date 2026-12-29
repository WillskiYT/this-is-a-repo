/** The two functions the room rules take from Node's crypto, for when they run in a browser tab. */
export const randomInt = (max: number) => { const top = 2 ** 32 - (2 ** 32 % max), n = new Uint32Array(1); do crypto.getRandomValues(n); while (n[0] >= top); return n[0] % max; };
export const randomBytes = (n: number) => { const b = crypto.getRandomValues(new Uint8Array(n)); return { toString: (_: 'base64url') => btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=/g, '') }; };
