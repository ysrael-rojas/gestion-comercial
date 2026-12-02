import { Module } from '@nestjs/common';
import { ConfigModule } from '../config/config.module.js';
import { AccountsController } from './accounts.controller.js';
import { AccountsService } from './accounts.service.js';

@Module({
  imports: [ConfigModule],
  controllers: [AccountsController],
  providers: [AccountsService],
})
export class AccountsModule {}
