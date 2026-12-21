import { z } from 'zod';
import { NAME_MAX_LENGTH } from './limits';
import { idSchema, publicKeySchema, signatureSchema } from './ids';
import { isStorableText } from './text';

/**
 * 1 to 40 characters after trimming. Zod counts a string's length in code points, as the
 * database's `char_length` does, so 40 emoji fit. A NUL or a lone surrogate is a `custom` issue.
 */
export const nameSchema = z
  .string()
  .trim()
  .min(1)
  .max(NAME_MAX_LENGTH)
  .refine(isStorableText, 'The name has a character that cannot be stored');
export type Name = z.infer<typeof nameSchema>;

export const registerDeviceRequestSchema = z.object({
  deviceId: idSchema,
  personId: idSchema,
  publicKey: publicKeySchema,
  signature: signatureSchema,
});
export type RegisterDeviceRequest = z.infer<typeof registerDeviceRequestSchema>;

export const registerDeviceResponseSchema = z.object({
  deviceId: idSchema,
  personId: idSchema,
});
export type RegisterDeviceResponse = z.infer<typeof registerDeviceResponseSchema>;

export const challengeRequestSchema = z.object({ deviceId: idSchema });
export type ChallengeRequest = z.infer<typeof challengeRequestSchema>;

export const challengeResponseSchema = z.object({
  challengeId: z.uuid(),
  nonce: z.base64url().length(43),
  expiresInSeconds: z.number().int().positive(),
});
export type ChallengeResponse = z.infer<typeof challengeResponseSchema>;

export const tokenRequestSchema = z.object({
  challengeId: z.uuid(),
  signature: signatureSchema,
});
export type TokenRequest = z.infer<typeof tokenRequestSchema>;

export const tokenResponseSchema = z.object({
  accessToken: z.string().min(1),
  expiresInSeconds: z.number().int().positive(),
});
export type TokenResponse = z.infer<typeof tokenResponseSchema>;

/** The UTF-8 text a device signs to register. */
export function registrationMessage(p: {
  deviceId: string;
  personId: string;
  publicKey: string;
}): string {
  return `izi-crawler:register:v1:${p.deviceId}:${p.personId}:${p.publicKey}`;
}

/** The UTF-8 text a device signs to get a token. */
export function tokenMessage(p: { challengeId: string; nonce: string }): string {
  return `izi-crawler:token:v1:${p.challengeId}:${p.nonce}`;
}
