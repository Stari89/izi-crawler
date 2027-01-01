import { randomInt } from 'node:crypto';
import { INVITE_CODE_ALPHABET, INVITE_CODE_LENGTH } from '@izi-crawler/shared';
import { Injectable } from '@nestjs/common';
import type { EntityManager } from 'typeorm';
import { TryAgain } from '../common/retry-transaction.js';
import { Crawl } from './crawl.entity.js';

/** How many codes in a row may be taken before the transaction is run again. */
const LOOKS = 5;

/** Makes the invite code of a crawl that starts. */
@Injectable()
export class InviteCodes {
  /** Random characters of the alphabet. */
  make(): string {
    let code = '';
    for (let i = 0; i < INVITE_CODE_LENGTH; i++) {
      code += INVITE_CODE_ALPHABET[randomInt(INVITE_CODE_ALPHABET.length)];
    }
    return code;
  }

  /**
   * A code no crawl has, as far as this transaction can see. Two starts can still pick one code
   * at the same moment: the unique index then fails the later insert, and with it the whole
   * transaction, which `retryTransaction` runs again. Nothing can be picked again inside it: a
   * failed statement ends the transaction.
   */
  async free(tx: EntityManager): Promise<string> {
    for (let look = 0; look < LOOKS; look++) {
      const code = this.make();
      if (!(await tx.existsBy(Crawl, { inviteCode: code }))) return code;
    }
    throw new TryAgain();
  }
}
