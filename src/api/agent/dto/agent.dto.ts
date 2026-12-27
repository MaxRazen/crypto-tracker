import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  IsBoolean,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';
import { NOTE_MAX_LENGTH } from '../../../agent/agent.service';

export class UpdateAgentSettingsDto {
  @ApiPropertyOptional({ description: 'What the agent is told on every run' })
  @IsOptional()
  @IsString()
  @MaxLength(20_000)
  prompt?: string;

  @ApiPropertyOptional({ description: 'Whether scheduled runs start' })
  @IsOptional()
  @IsBoolean()
  enabled?: boolean;

  @ApiPropertyOptional({
    description: 'Recurring schedule, 5-field cron in UTC (null clears it)',
    example: '0 8 * * *',
    type: String,
    nullable: true,
  })
  @IsOptional()
  @IsString()
  cron?: string | null;

  @ApiPropertyOptional({
    description: 'One-off run, ISO datetime with an offset (null clears it)',
    example: '2026-12-28T15:00:00Z',
    type: String,
    nullable: true,
  })
  @IsOptional()
  @IsString()
  runAt?: string | null;
}

export class AgentNoteDto {
  @ApiProperty({ maxLength: NOTE_MAX_LENGTH })
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @IsNotEmpty()
  @MaxLength(NOTE_MAX_LENGTH)
  note: string;
}

export class AgentRunLogDto {
  @ApiProperty({ example: 125 })
  @Type(() => Number)
  @IsInt()
  exitCode: number;

  @ApiProperty({ description: 'What the container printed' })
  @IsString()
  output: string;
}
