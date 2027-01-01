import { Injectable } from '@nestjs/common';
import type { EntityManager } from 'typeorm';

/** Runs in the transaction that changed the name, with the new name. */
export type NameChangedListener = (
  tx: EntityManager,
  personId: string,
  name: string,
) => Promise<void>;

/**
 * Reads, with no lock, the other persons whose feeds a listener will write to when this person's
 * data is deleted. The deletion locks them with the person, in ascending ID.
 */
export type LeavingNeedsListener = (tx: EntityManager, personId: string) => Promise<string[]>;

/**
 * Runs in the transaction that deletes the person, before the person's row is deleted. `held`
 * has the persons whose rows the transaction holds, the person included. A listener that finds,
 * once it has its own locks, that it needs someone who is not held throws `TryAgain`.
 */
export type PersonLeavingListener = (
  tx: EntityManager,
  personId: string,
  held: ReadonlySet<string>,
) => Promise<void>;

/**
 * Events about a person, so a module can react to them without the module that raises them
 * importing it. A provider registers its listener in its `onModuleInit`.
 */
@Injectable()
export class PersonEvents {
  private readonly nameChangedListeners: NameChangedListener[] = [];
  private readonly leavingListeners: PersonLeavingListener[] = [];
  private readonly leavingNeedsListeners: LeavingNeedsListener[] = [];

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

  onLeavingNeeds(listener: LeavingNeedsListener): void {
    this.leavingNeedsListeners.push(listener);
  }

  /** The other persons the leaving listeners will write to, as things stand with no lock held. */
  async leavingNeeds(tx: EntityManager, personId: string): Promise<string[]> {
    const needed = new Set<string>();
    for (const listener of this.leavingNeedsListeners) {
      for (const id of await listener(tx, personId)) needed.add(id);
    }
    needed.delete(personId);
    return [...needed];
  }

  /** Runs the listeners one after another, in the order they registered. */
  async leaving(tx: EntityManager, personId: string, held: ReadonlySet<string>): Promise<void> {
    for (const listener of this.leavingListeners) await listener(tx, personId, held);
  }
}
