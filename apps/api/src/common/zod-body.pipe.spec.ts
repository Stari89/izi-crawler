import { HttpException } from '@nestjs/common';
import { z } from 'zod';
import { ZodBody } from './zod-body.pipe.js';

const schema = z.object({ name: z.string().trim().min(1) });

describe('ZodBody', () => {
  it('returns the parsed body', () => {
    expect(new ZodBody(schema).transform({ name: '  Ana ' })).toEqual({ name: 'Ana' });
  });

  it('throws 400 invalid_request for a body that fails the schema', () => {
    let thrown: unknown;
    try {
      new ZodBody(schema).transform({ name: 3 });
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(HttpException);
    const error = thrown as HttpException;
    expect(error.getStatus()).toBe(400);
    expect(error.getResponse()).toMatchObject({ statusCode: 400, code: 'invalid_request' });
  });
});
