import { SetMetadata } from '@nestjs/common';

/** The metadata key the guard reads; a plain string, so it is the same in every module copy. */
export const IS_PUBLIC = 'izi:isPublic';

/** Marks a route or a controller as open: the guard lets it through without a token. */
export const Public = (): MethodDecorator & ClassDecorator => SetMetadata(IS_PUBLIC, true);
