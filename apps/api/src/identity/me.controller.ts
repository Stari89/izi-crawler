import { Controller, Delete, HttpCode, Inject } from '@nestjs/common';
import { CurrentIdentity } from './current-identity.decorator.js';
import { IdentityService } from './identity.service.js';
import type { Identity } from './token.service.js';

@Controller('me')
export class MeController {
  constructor(@Inject(IdentityService) private readonly identity: IdentityService) {}

  /** Deletes the caller's person and everything that hangs off it. */
  @Delete()
  @HttpCode(204)
  async deleteMe(@CurrentIdentity() identity: Identity): Promise<void> {
    await this.identity.deleteMe(identity);
  }
}
