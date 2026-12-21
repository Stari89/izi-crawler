import { Column, Entity, Index, PrimaryColumn } from 'typeorm';

@Entity({ name: 'devices' })
@Index('devices_person_id', ['personId'])
export class Device {
  @PrimaryColumn({ type: 'uuid' })
  id!: string;

  @Column({ name: 'person_id', type: 'uuid' })
  personId!: string;

  @Column({ name: 'public_key', type: 'bytea', unique: true })
  publicKey!: Buffer;

  @Column({ name: 'created_at', type: 'timestamptz' })
  createdAt!: Date;
}
