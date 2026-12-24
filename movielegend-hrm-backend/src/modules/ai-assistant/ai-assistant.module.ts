import { Module } from '@nestjs/common';
import { Phase2PolicyModule } from '../phase2-policy/phase2-policy.module';
import { TimeModule } from '../time/time.module';
import { AiAssistantController } from './ai-assistant.controller';
import { AiAssistantService } from './ai-assistant.service';
import { AiToolsService } from './ai-tools.service';

@Module({
  imports: [Phase2PolicyModule, TimeModule],
  controllers: [AiAssistantController],
  providers: [AiAssistantService, AiToolsService],
  exports: [AiAssistantService],
})
export class AiAssistantModule {}
