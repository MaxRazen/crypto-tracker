import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AgentNoteEntity } from './entities/agent-note.entity';
import { AgentRunLogEntity } from './entities/agent-run-log.entity';
import { AgentSettingsEntity } from './entities/agent-settings.entity';
import { AgentService } from './agent.service';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      AgentSettingsEntity,
      AgentNoteEntity,
      AgentRunLogEntity,
    ]),
  ],
  providers: [AgentService],
  exports: [AgentService],
})
export class AgentModule {}
