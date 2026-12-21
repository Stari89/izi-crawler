import { Injectable } from '@nestjs/common';
import type { EntityManager } from 'typeorm';

/** Runs in the transaction that changed the name, with the new name. */
export type NameChangedListener = (
  tx: EntityManager,
  personId: string,
  name: string,
) => Promise<void>;

/** Runs in the transaction that deletes the person, before the person's row is deleted. */
export type PersonLeavingListener = (tx: EntityManager, personId: string) => Promise<void>;

/**
 * Events about a person, so a module can react to them without the module that raises them
 * importing it. A provider registers its listener in its `onModuleInit`.
 */
@Injectable()
export class PersonEvents {
  private readonly nameChangedListeners: NameChangedListener[] = [];
  private readonly leavingListeners: PersonLeavingListener[] = [];

  onNameChanged(listener: NameChangedListener): void {
    this.nameChangedListeners.push(listener);
  }

  onLeaving(listener: PersonLeavingListener): void {
    this.leavingListeners.push(listener);
  }

  /** Runs the listeners one after another, in the order they registered. */
  async nameChanged(tx: EntityManager, personId: string, name: string): Promise<void> {
    for (const listener of this.nameChangedListeners) await listener(tx, personId, name);
  }

  /** Runs the listeners one after another, in the order they registered. */
  async leaving(tx: EntityManager, personId: string): Promise<void> {
    for (const listener of this.leavingListeners) await listener(tx, personId);
  }
}
