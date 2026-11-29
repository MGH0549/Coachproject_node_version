import { PrismaMariaDb } from '@prisma/adapter-mariadb';
import { readFileSync } from 'node:fs';
import { mysqlAdapter } from '../src/infrastructure/database/mysql-adapter';

jest.mock('@prisma/adapter-mariadb');
jest.mock('node:fs', () => ({ readFileSync: jest.fn(() => 'private CA') }));

describe('MySQL adapter configuration', () => {
  it('decodes URL credentials and enforces five connections and UTC', () => {
    mysqlAdapter(
      'mysql://coach%40host:p%3Ass@localhost:3307/coaching_test?connection_limit=100',
    );
    expect(PrismaMariaDb).toHaveBeenCalledWith(
      expect.objectContaining({
        user: 'coach@host',
        password: 'p:ss',
        database: 'coaching_test',
        port: 3307,
        connectionLimit: 5,
        timezone: '+00:00',
        initSql: "SET time_zone = '+00:00'",
        charset: 'utf8mb4',
      }),
    );
  });
  it('enables certificate-verified TLS with system roots or an explicit CA', () => {
    mysqlAdapter('mysql://coach:pass@host/db?sslaccept=strict');
    expect(PrismaMariaDb).toHaveBeenLastCalledWith(
      expect.objectContaining({ ssl: { rejectUnauthorized: true } }),
    );
    mysqlAdapter('mysql://coach:pass@host/db?sslaccept=strict&sslcert=ca.pem');
    expect(readFileSync).toHaveBeenCalledWith('ca.pem', 'utf8');
    expect(PrismaMariaDb).toHaveBeenLastCalledWith(
      expect.objectContaining({
        ssl: { rejectUnauthorized: true, ca: 'private CA' },
      }),
    );
  });
  it('rejects other protocols and insecure TLS settings', () => {
    expect(() => mysqlAdapter('postgresql://host/db')).toThrow('mysql://');
    expect(() =>
      mysqlAdapter('mysql://host/db?sslaccept=accept_invalid_certs'),
    ).toThrow('strict');
  });
});
