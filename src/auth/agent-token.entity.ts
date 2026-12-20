import { Column, Entity, PrimaryColumn } from 'typeorm';

export const AGENT_SCOPES = ['read', 'rules:write', 'orders:write'] as const;
export type AgentScope = (typeof AGENT_SCOPES)[number];

/** Registry of minted agent JWTs. The token itself is never stored. */
@Entity('agent_tokens')
export class AgentTokenEntity {
  @PrimaryColumn()
  jti: string;

  @Column({ type: 'text' })
  name: string;

  @Column({ type: 'simple-json' })
  scopes: AgentScope[];

  @Column({ type: 'bigint' })
  createdAt: number;

  @Column({ type: 'bigint' })
  expiresAt: number;

  @Column({ type: 'bigint', nullable: true })
  lastUsedAt?: number;

  @Column({ type: 'bigint', nullable: true })
  revokedAt?: number;
}
