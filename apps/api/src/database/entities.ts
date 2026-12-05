// Single source of truth for TypeORM entities, used by the Nest app and the TypeORM CLI
// (the CLI never runs Nest's autoLoadEntities). Every new entity class MUST be added here.
export const entities: (new (...args: never[]) => object)[] = [];
