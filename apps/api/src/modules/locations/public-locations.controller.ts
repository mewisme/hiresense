import { Controller, Get, Header } from '@nestjs/common';
import { LocationsService } from './locations.service';

@Controller('public/locations')
export class PublicLocationsController {
  constructor(private readonly locationsService: LocationsService) {}

  @Get('tree')
  @Header('Cache-Control', 'public, max-age=3600')
  tree() {
    return this.locationsService.getTree();
  }
}
