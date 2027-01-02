import { z } from 'zod';
import { idSchema, timeSchema } from './ids';
import { nameSchema } from './identity';
import { ACTION_DEPENDS_ON_MAX, ACTION_TYPE_MAX_LENGTH } from './limits';
import { placeInputSchema } from './places';
import { isStorableText } from './text';

/**
 * What every action has. It keeps the keys it does not know, because a push is read with it
 * before the action's type is: the type's own schema then refuses an unknown key.
 */
export const actionEnvelopeSchema = z.looseObject({
  id: idSchema,
  type: z
    .string()
    .max(ACTION_TYPE_MAX_LENGTH)
    .refine(isStorableText, 'The type has a character that cannot be stored'),
  happenedAt: timeSchema,
  dependsOn: z.array(idSchema).max(ACTION_DEPENDS_ON_MAX).optional(),
});
export type ActionEnvelope = z.infer<typeof actionEnvelopeSchema>;

export const setNameActionSchema = z.strictObject({
  ...actionEnvelopeSchema.shape,
  type: z.literal('set-name'),
  name: nameSchema,
});
export type SetNameAction = z.infer<typeof setNameActionSchema>;

export const startCrawlActionSchema = z.strictObject({
  ...actionEnvelopeSchema.shape,
  type: z.literal('start-crawl'),
  crawlId: idSchema,
});
export type StartCrawlAction = z.infer<typeof startCrawlActionSchema>;

/**
 * A check-in: the crew is at this place. An action that belongs to a crawl has `crawlId` at its
 * top: the push reads it there, before the action's type is known, to lock the crawl.
 *
 * It always carries the whole place, also one the crawl already has (the server then uses its own
 * and ignores this copy), so a check-in needs no earlier check-in to have been accepted. `after`
 * is the newest check-in of the crawl the device held when this one was made, its own unsent ones
 * included; null when it held none.
 */
export const checkInActionSchema = z.strictObject({
  ...actionEnvelopeSchema.shape,
  type: z.literal('check-in'),
  crawlId: idSchema,
  checkInId: idSchema,
  place: placeInputSchema,
  after: idSchema.nullable(),
});
export type CheckInAction = z.infer<typeof checkInActionSchema>;

/**
 * The actions a device writes into its outbox. A check-in is not among them yet: the API takes
 * it, and the device gets it together with what it does to the device's own data (its kind in
 * `ACTION_KINDS`), in the slice that builds checking in.
 */
export const actionSchema = z.discriminatedUnion('type', [
  setNameActionSchema,
  startCrawlActionSchema,
]);
export type Action = z.infer<typeof actionSchema>;

export const REFUSALS = {
  already_in_crawl: 'You are already in a crawl',
  crawl_ended: 'The crawl has ended',
  crawl_full: 'This crawl has too many check-ins',
  depends_on_refused: 'Something this depended on was not sent',
  invalid_action: 'This could not be read',
  name_length: 'A name is 1 to 40 characters',
  not_in_crawl: 'You are not in this crawl',
} as const;
export type RefusalCode = keyof typeof REFUSALS;

const refusalCodes = Object.keys(REFUSALS) as [RefusalCode, ...RefusalCode[]];

export const actionResultSchema = z.union([
  z.object({ id: idSchema, status: z.literal('accepted') }),
  z.object({
    id: idSchema,
    status: z.literal('refused'),
    code: z.enum(refusalCodes),
    reason: z.string(),
  }),
]);
export type ActionResult = z.infer<typeof actionResultSchema>;

const [acceptedResultSchema, refusedResultSchema] = actionResultSchema.options;

/** A result as a device accepts it: a newer server may refuse with a code its app does not know. */
export const receivedActionResultSchema = z.union([
  acceptedResultSchema,
  refusedResultSchema.extend({ code: z.string().min(1), reason: z.string().optional() }),
]);
export type ReceivedActionResult = z.infer<typeof receivedActionResultSchema>;
