import { getRandomBytes } from 'expo-crypto';

const defaultSource = (length: number): Uint8Array => getRandomBytes(length);

let source: (length: number) => Uint8Array = defaultSource;

export function randomBytes(length: number): Uint8Array {
  return source(length);
}

export function setRandomSource(next: (length: number) => Uint8Array): void {
  source = next;
}

export function resetRandomSource(): void {
  source = defaultSource;
}
