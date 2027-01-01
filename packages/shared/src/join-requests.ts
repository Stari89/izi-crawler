import { z } from 'zod';
import { idSchema } from './ids';
import { inviteCodeSchema } from './invites';
import { myJoinRequestRecordSchema } from './records';

/** `requestId` is made on the device, so the same ask sent twice is one request. */
export const askToJoinRequestSchema = z.strictObject({
  requestId: idSchema,
  code: inviteCodeSchema,
});
export type AskToJoinRequest = z.infer<typeof askToJoinRequestSchema>;

/** The request as the person's own feed has it. */
export const askToJoinResponseSchema = z.object({ request: myJoinRequestRecordSchema });
export type AskToJoinResponse = z.infer<typeof askToJoinResponseSchema>;

export const joinAnswerSchema = z.enum(['let-in', 'decline']);
export type JoinAnswer = z.infer<typeof joinAnswerSchema>;

export const answerJoinRequestSchema = z.strictObject({ answer: joinAnswerSchema });
export type AnswerJoinRequest = z.infer<typeof answerJoinRequestSchema>;

export const answerJoinResponseSchema = z.object({});
export type AnswerJoinResponse = z.infer<typeof answerJoinResponseSchema>;
