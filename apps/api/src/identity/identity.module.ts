import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { FeedsModule } from '../feeds/feeds.module.js';
import { DevicesController } from './devices.controller.js';
import { Device } from './device.entity.js';
import { IdentityService } from './identity.service.js';
import { Person } from './person.entity.js';

@Module({
  imports: [FeedsModule, TypeOrmModule.forFeature([Person, Device])],
  controllers: [DevicesController],
  providers: [IdentityService],
  exports: [IdentityService],
})
export class IdentityModule {}
