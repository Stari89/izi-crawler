import { describe, expect, it } from 'vitest';
import { actionEnvelopeSchema, actionSchema, REFUSALS } from './index';

const id = () => '0190a1b2-c3d4-7e5f-8a6b-7c8d9e0f1a2b';
const happenedAt = '2026-12-21T10:00:00Z';

describe('actionSchema', () => {
  it('parses set-name and start-crawl', () => {
    expect(
      actionSchema.safeParse({ id: id(), type: 'set-name', happenedAt, name: 'Ana' }).success,
    ).toBe(true);
    expect(
      actionSchema.safeParse({ id: id(), type: 'start-crawl', happenedAt, crawlId: id() }).success,
    ).toBe(true);
  });
  it('refuses a 41 character name', () => {
    expect(
      actionSchema.safeParse({ id: id(), type: 'set-name', happenedAt, name: 'a'.repeat(41) })
        .success,
    ).toBe(false);
  });
});

describe('actionEnvelopeSchema', () => {
  it('keeps the other keys of an unknown type', () => {
    const parsed = actionEnvelopeSchema.parse({
      id: id(),
      type: 'dance',
      happenedAt,
      steps: 3,
    });
    expect(parsed).toMatchObject({ type: 'dance', steps: 3 });
  });
});

describe('REFUSALS', () => {
  it('has the exact copy', () => {
    expect(REFUSALS.already_in_crawl).toBe('You are already in a crawl');
  });
});
