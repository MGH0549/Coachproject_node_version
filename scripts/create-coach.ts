import 'dotenv/config';
import { PrismaClient } from '@prisma/client';
import { mysqlAdapter } from '../src/infrastructure/database/mysql-adapter';
import { ArgonCrypto } from '../src/infrastructure/auth/crypto';
async function main() {
  const email = process.env.COACH_EMAIL?.toLowerCase();
  const password = process.env.COACH_PASSWORD;
  if (
    !email ||
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
    !password ||
    password.length < 12 ||
    password.length > 128 ||
    !/\p{L}/u.test(password) ||
    !/\d/.test(password)
  )
    throw new Error(
      'Set COACH_EMAIL and COACH_PASSWORD (12–128 characters, letters and digits) in your environment',
    );
  const db = new PrismaClient({
    adapter: mysqlAdapter(process.env.DATABASE_URL ?? ''),
  });
  try {
    await db.$transaction(
      async (tx) => {
        // Serializable predicate locking prevents simultaneous first-coach creation.
        if (await tx.user.count({ where: { role: 'Coach' } }))
          throw new Error('A coach already exists');
        await tx.user.create({
          data: {
            email,
            passwordHash: await new ArgonCrypto().hash(password),
            role: 'Coach',
            consentAt: new Date(),
          },
        });
      },
      { isolationLevel: 'Serializable' },
    );
    console.log('Coach created');
  } finally {
    await db.$disconnect();
  }
}
void main().catch(() => {
  console.error(
    'Coach creation failed. Check credentials, database access, and whether a coach already exists.',
  );
  process.exitCode = 1;
});
