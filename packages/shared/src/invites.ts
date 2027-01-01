import { z } from 'zod';
import { timeSchema } from './ids';
import { INVITE_CODE_ALPHABET, INVITE_CODE_LENGTH } from './limits';

/** Exactly as the server made it: upper case, no spaces. The device tidies what a person types. */
export const inviteCodeSchema = z
  .string()
  .regex(new RegExp(`^[${INVITE_CODE_ALPHABET}]{${INVITE_CODE_LENGTH}}$`));
export type InviteCode = z.infer<typeof inviteCodeSchema>;

export const lookUpInviteRequestSchema = z.strictObject({ code: inviteCodeSchema });
export type LookUpInviteRequest = z.infer<typeof lookUpInviteRequestSchema>;

/**
 * All that someone with a code gets of a crawl before they are let in: its name (and the start an
 * unnamed crawl's name is made from), who started it and how many are in it. Never its ID.
 */
export const lookUpInviteResponseSchema = z.object({
  crawl: z.object({
    name: z.string().nullable(),
    startedAt: timeSchema,
    startedByName: z.string().nullable(),
    memberCount: z.number().int().nonnegative(),
  }),
});
export type LookUpInviteResponse = z.infer<typeof lookUpInviteResponseSchema>;

/** What a person types, made a code's shape: upper case, with no spaces and no dashes. */
export function tidyInviteCode(text: string): string {
  return text.toUpperCase().replace(/[\s-]/g, '');
}

// A link whose path is `join/<code>`: the web's (`https://<host>/join/<code>`) or the app's own
// (`<scheme>://join/<code>`). `join` must be a whole part of the path.
const JOIN_LINK = /^[a-z][a-z0-9+.-]*:\/\/(?:[^/?#]*\/)*?join\/([^/?#]+)\/?(?:[?#].*)?$/i;

/**
 * The invite code in what was typed, pasted or scanned: a bare code, however it was typed, or a
 * join link. A link may come as people paste it: without its `https://`, with words before it,
 * or with the full stop of the sentence it ended. Null when there is no code in it. It says
 * nothing about whether a crawl has the code.
 */
export function parseInviteCode(text: string): InviteCode | null {
  const trimmed = text.trim();
  const whole = JOIN_LINK.exec(trimmed);
  if (whole) {
    const code = tidyInviteCode(whole[1]!);
    if (inviteCodeSchema.safeParse(code).success) return code;
  }
  // The last word that could be a link, without the punctuation after it.
  const word = trimmed
    .split(/\s+/)
    .reverse()
    .find((part) => /join\//i.test(part))
    ?.replace(/[.,;:!?)\]>'"]+$/, '');
  const link = word
    ? JOIN_LINK.exec(/^[a-z][a-z0-9+.-]*:\/\//i.test(word) ? word : `https://${word}`)
    : null;
  const code = tidyInviteCode(link ? link[1]! : trimmed);
  return inviteCodeSchema.safeParse(code).success ? code : null;
}
