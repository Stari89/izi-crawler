import { Column, Entity, Index, PrimaryColumn } from 'typeorm';

@Entity({ name: 'auth_challenges' })
@Index('auth_challenges_device_id', ['deviceId'])
export class AuthChallenge {
  @PrimaryColumn({ type: 'uuid' })
  id!: string;

  @Column({ name: 'device_id', type: 'uuid' })
  deviceId!: string;

  @Column({ type: 'bytea' })
  nonce!: Buffer;

  @Column({ name: 'expires_at', type: 'timestamptz' })
  expiresAt!: Date;
}
