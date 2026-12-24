import { randomInt } from 'node:crypto';

/** Partner codes: 8 characters from an alphabet without look-alikes (no I, L, O, 0 or 1), shown as XXXX-XXXX. */
export const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export const CODE_LENGTH = 8;

export const newCode = () => Array.from({ length: CODE_LENGTH }, () => CODE_ALPHABET[randomInt(CODE_ALPHABET.length)]).join('');
/** What the user typed, as stored: case and separators do not matter. */
export const normalizeCode = (raw: string) => raw.toUpperCase().replace(/[\s-]/g, '');
export const isCodeShape = (c: string) => c.length === CODE_LENGTH && [...c].every((ch) => CODE_ALPHABET.includes(ch));
export const showCode = (c: string) => `${c.slice(0, 4)}-${c.slice(4)}`;
