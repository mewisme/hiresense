import { Module } from '@nestjs/common';
import { MetricsModule } from '../metrics/metrics.module';
import { SeedStorageProvider } from './providers/seed/seed-storage.provider';
import { R2StorageProvider } from './providers/r2/r2-storage.provider';
import { StorageService } from './storage.service';

@Module({
  imports: [MetricsModule],
  providers: [SeedStorageProvider, R2StorageProvider, StorageService],
  exports: [StorageService],
})
export class StorageModule {}
