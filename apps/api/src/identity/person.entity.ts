import { Column, Entity, PrimaryColumn } from 'typeorm';
import { bigintAsNumber } from '../database/bigint-transformer.js';

@Entity({ name: 'persons' })
export class Person {
  @PrimaryColumn({ type: 'uuid' })
  id!: string;

  @Column({ type: 'text', nullable: true })
  name!: string | null;

  @Column({ name: 'name_changed_at', type: 'timestamptz', nullable: true })
  nameChangedAt!: Date | null;

  @Column({ name: 'feed_seq', type: 'bigint', default: 0, transformer: bigintAsNumber })
  feedSeq!: number;

  @Column({ name: 'created_at', type: 'timestamptz' })
  createdAt!: Date;
}
