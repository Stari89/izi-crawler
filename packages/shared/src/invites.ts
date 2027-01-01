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
