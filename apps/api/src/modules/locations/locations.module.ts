import { Module } from '@nestjs/common';
import { LocationsRepository } from './locations.repository';
import { LocationsService } from './locations.service';
import { PublicLocationsController } from './public-locations.controller';

@Module({
  providers: [LocationsService, LocationsRepository],
  exports: [LocationsService],
})
export class LocationsCoreModule {}

@Module({
  imports: [LocationsCoreModule],
  controllers: [PublicLocationsController],
  exports: [LocationsCoreModule],
})
export class LocationsModule {}
