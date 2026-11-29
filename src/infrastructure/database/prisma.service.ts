import { Injectable, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import { mysqlAdapter } from './mysql-adapter';
import { ConfigService } from '@nestjs/config';
@Injectable()
export class PrismaService
  extends PrismaClient
  implements OnModuleInit, OnModuleDestroy
{
  constructor(config: ConfigService) {
    super({
      adapter: mysqlAdapter(config.getOrThrow<string>('DATABASE_URL')),
    });
  }
  async onModuleInit() {
    for (let attempt = 0; ; attempt++) {
      try {
        await this.$connect();
        return;
      } catch (error) {
        if (attempt >= 3) throw error;
        await new Promise((resolve) => setTimeout(resolve, 250 * 2 ** attempt));
      }
    }
  }
  async onModuleDestroy() {
    await this.$disconnect();
  }
}
