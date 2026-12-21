import { Injectable } from '@nestjs/common';
import type { EntityManager } from 'typeorm';

/** Runs in the transaction that changed the name, with the new name. */
export type NameChangedListener = (
  tx: EntityManager,
  personId: string,
  name: string,
) => Promise<void>;

/**
 * Events about a person, so a module can react to them without the module that raises them
 * importing it. A provider registers its listener in its `onModuleInit`.
 */
@Injectable()
export class PersonEvents {
  private readonly nameChangedListeners: NameChangedListener[] = [];

  onNameChanged(listener: NameChangedListener): void {
    this.nameChangedListeners.push(listener);
  }

  /** Runs the listeners one after another, in the order they registered. */
  async nameChanged(tx: EntityManager, personId: string, name: string): Promise<void> {
    for (const listener of this.nameChangedListeners) await listener(tx, personId, name);
  }
}
