import { PrismaMariaDb } from '@prisma/adapter-mariadb';
import { readFileSync } from 'node:fs';

export function mysqlAdapter(databaseUrl: string) {
  const url = new URL(databaseUrl);
  if (url.protocol !== 'mysql:')
    throw new Error('DATABASE_URL must use mysql://');
  const ssl = url.searchParams.get('sslaccept');
  if (ssl && ssl !== 'strict') throw new Error('Use sslaccept=strict for TLS');
  const ca = url.searchParams.get('sslcert');
  return new PrismaMariaDb({
    host: url.hostname,
    port: Number(url.port || 3306),
    user: decodeURIComponent(url.username),
    password: decodeURIComponent(url.password),
    database: decodeURIComponent(url.pathname.slice(1)),
    connectionLimit: 5,
    charset: 'utf8mb4',
    timezone: '+00:00',
    initSql: "SET time_zone = '+00:00'",
    ...(ssl || ca
      ? {
          ssl: {
            rejectUnauthorized: true,
            ...(ca ? { ca: readFileSync(ca, 'utf8') } : {}),
          },
        }
      : {}),
  });
}
