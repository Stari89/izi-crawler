import { Column, Entity, PrimaryColumn } from 'typeorm';

@Entity({ name: 'processed_actions' })
export class ProcessedAction {
  @PrimaryColumn({ name: 'action_id', type: 'uuid' })
  actionId!: string;

  @Column({ name: 'person_id', type: 'uuid' })
  personId!: string;

  @Column({ type: 'text' })
  type!: string;

  @Column({ type: 'text' })
  status!: 'accepted' | 'refused';

  @Column({ type: 'text', nullable: true })
  code!: string | null;

  @Column({ type: 'text', nullable: true })
  reason!: string | null;

  @Column({ name: 'received_at', type: 'timestamptz' })
  receivedAt!: Date;
}
