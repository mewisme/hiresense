import { Injectable, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaPg } from '@prisma/adapter-pg';
import { parseDatabaseUrl } from '../../config/database.config';

import { PrismaClient } from '../../generated/prisma/client';

@Injectable()
export class PrismaService
  extends PrismaClient
  implements OnModuleInit, OnModuleDestroy
{
  constructor(configService: ConfigService) {
    const connectionString = configService.getOrThrow<string>('database.url');
    const schema =
      configService.get<string>('database.schema') ??
      parseDatabaseUrl(connectionString).schema ??
      'public';
    const connection = new URL(connectionString);
    // The adapter option scopes generated queries; PostgreSQL search_path also
    // scopes our raw SQL. Preserve existing startup options and TLS parameters.
    const searchPath = `"${schema.replaceAll('"', '""')}",public`.replace(
      /[\\\s]/gu,
      '\\$&',
    );
    const options = connection.searchParams.get('options');
    connection.searchParams.set(
      'options',
      `${options ? `${options} ` : ''}-c search_path=${searchPath}`,
    );
    const adapter = new PrismaPg(
      {
        connectionString: connection.toString(),
        max: configService.get<number>('database.maxConnections') ?? 4,
      },
      { schema },
    );

    super({
      adapter,
    });
  }

  async onModuleInit(): Promise<void> {
    await this.$connect();
  }

  async onModuleDestroy(): Promise<void> {
    await this.$disconnect();
  }
}
