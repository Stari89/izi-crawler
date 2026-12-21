import { z } from 'zod';

export const idSchema = z.uuidv7();
export type Id = z.infer<typeof idSchema>;

export const timeSchema = z.iso.datetime();
export type Time = z.infer<typeof timeSchema>;

export const publicKeySchema = z.base64url().length(43);
export type PublicKey = z.infer<typeof publicKeySchema>;

export const signatureSchema = z.base64url().length(86);
export type Signature = z.infer<typeof signatureSchema>;
