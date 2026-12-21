import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { TypeOrmModule } from '@nestjs/typeorm';
import { FeedsModule } from '../feeds/feeds.module.js';
import { AuthController } from './auth.controller.js';
import { AuthGuard } from './auth.guard.js';
import { AuthService } from './auth.service.js';
import { DevicesController } from './devices.controller.js';
import { Device } from './device.entity.js';
import { IdentityService } from './identity.service.js';
import { MeController } from './me.controller.js';
import { Person } from './person.entity.js';
import { SetNameHandler } from './set-name.handler.js';
import { TokenService } from './token.service.js';

@Module({
  imports: [FeedsModule, TypeOrmModule.forFeature([Person, Device])],
  controllers: [DevicesController, AuthController, MeController],
  providers: [
    IdentityService,
    TokenService,
    AuthService,
    SetNameHandler,
    { provide: APP_GUARD, useClass: AuthGuard },
  ],
  exports: [IdentityService, SetNameHandler],
})
export class IdentityModule {}
