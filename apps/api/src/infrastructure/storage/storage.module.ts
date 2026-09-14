import { Module } from '@nestjs/common';
import { MetricsModule } from '../metrics/metrics.module';
import { DiscordAttachmentUrlCacheService } from './providers/discloud/discord/discord-attachment-url-cache.service';
import { DiscordClient } from './providers/discloud/discord/discord.client';
import { DisCloudStorageProvider } from './providers/discloud/discloud-storage.provider';
import { DiscordChunksRepository } from './providers/discloud/repositories/discord-chunks.repository';
import { DiscordFilePartsRepository } from './providers/discloud/repositories/discord-file-parts.repository';
import { StorageService } from './storage.service';

@Module({
  imports: [MetricsModule],
  providers: [
    DiscordAttachmentUrlCacheService,
    DiscordClient,
    DiscordChunksRepository,
    DiscordFilePartsRepository,
    DisCloudStorageProvider,
    StorageService,
  ],
  exports: [StorageService],
})
export class StorageModule {}
