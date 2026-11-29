import 'reflect-metadata';
import { ConfigService } from '@nestjs/config';
import { randomUUID } from 'node:crypto';
import { PrismaService } from '../../src/infrastructure/database/prisma.service';
import { PrismaStore } from '../../src/infrastructure/database/store';
import { CairoClock } from '../../src/infrastructure/clock';
import { Actor } from '../../src/domain/models';

const url = process.env.TEST_DATABASE_URL;
if (!url || !/test/i.test(new URL(url).pathname))
  throw new Error('TEST_DATABASE_URL must point to a dedicated test database');

describe('MySQL storage and default-isolation concurrency', () => {
  const db = new PrismaService(new ConfigService({ DATABASE_URL: url }));
  const store = new PrismaStore(db);
  const suffix = randomUUID();
  const name = `${suffix} أحمد محمد Bench PRESS`;
  let userId: string;
  let clientId: string;
  let exerciseId: string;
  let planId: string;
  let placementId: string;
  let dietId: string;
  let mealId: string;
  let optionId: string;
  let actor: Actor;
  beforeAll(async () => {
    await db.$connect();
    const user = await db.user.create({
      data: {
        email: `${suffix}@example.com`,
        passwordHash: 'unused',
        consentAt: new Date(),
        profile: { create: { fullName: name, whatsapp: '201000000000' } },
      },
      include: { profile: true },
    });
    userId = user.id;
    clientId = user.profile!.id;
    actor = { id: userId, role: 'Coach' };
    const exercise = await db.exercise.create({
      data: { name, muscleGroup: 'legs', youtubeVideoId: 'abcdefghijk' },
    });
    exerciseId = exercise.id;
    const plan = await db.trainingPlan.create({
      data: {
        clientId,
        name,
        days: {
          create: {
            name: 'day',
            order: 1,
            exercises: {
              create: {
                exerciseId,
                sets: 3,
                reps: '8',
                restSeconds: 60,
                order: 1,
              },
            },
          },
        },
      },
      include: { days: { include: { exercises: true } } },
    });
    planId = plan.id;
    placementId = plan.days[0].exercises[0].id;
    const diet = await db.dietPlan.create({
      data: {
        clientId,
        name,
        calories: 100,
        protein: 10,
        carbs: 10,
        fat: 2,
        meals: {
          create: {
            name: 'meal',
            order: 1,
            options: {
              create: { name, calories: 100, protein: 10, carbs: 10, fat: 2 },
            },
          },
        },
      },
      include: { meals: { include: { options: true } } },
    });
    dietId = diet.id;
    mealId = diet.meals[0].id;
    optionId = diet.meals[0].options[0].id;
    await db.trainingPlan.create({ data: { name, isTemplate: true } });
    await db.dietPlan.create({
      data: {
        name,
        isTemplate: true,
        calories: 0,
        protein: 0,
        carbs: 0,
        fat: 0,
      },
    });
  });
  afterAll(async () => {
    await db.user.deleteMany({ where: { id: userId } });
    await db.trainingPlan.deleteMany({ where: { name } });
    await db.dietPlan.deleteMany({ where: { name } });
    await db.exercise.deleteMany({ where: { id: exerciseId } });
    await db.auditLog.deleteMany({ where: { actorId: userId } });
    await db.$disconnect();
  });
  it('uses REPEATABLE READ, UTC, and utf8mb4_unicode_ci on every table and database', async () => {
    const [settings] = await db.$queryRaw<
      { isolationLevel: string; zone: string; collation: string }[]
    >`
      SELECT @@transaction_isolation AS isolationLevel, @@session.time_zone AS zone, @@collation_database AS collation`;
    expect(settings).toEqual({
      isolationLevel: 'REPEATABLE-READ',
      zone: '+00:00',
      collation: 'utf8mb4_unicode_ci',
    });
    const tables = await db.$queryRaw<{ TABLE_COLLATION: string }[]>`
      SELECT TABLE_COLLATION FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_TYPE = 'BASE TABLE'`;
    expect(tables).toHaveLength(20);
    expect(
      tables.every((t) => t.TABLE_COLLATION === 'utf8mb4_unicode_ci'),
    ).toBe(true);
  });
  it('round-trips Arabic unchanged and searches every text filter without case sensitivity', async () => {
    expect(
      (await db.clientProfile.findUniqueOrThrow({ where: { id: clientId } }))
        .fullName,
    ).toBe(name);
    expect(
      (await db.exercise.findUniqueOrThrow({ where: { id: exerciseId } })).name,
    ).toBe(name);
    // Arabic has no upper/lower case; mixed Arabic/Latin queries exercise both properties.
    for (const search of ['أحمد محمد bench press', 'أحمد محمد BENCH PRESS']) {
      const q = { page: 1, pageSize: 100, search };
      expect(
        (await store.clients(q, new Date())).items.some(
          (x) => x.id === clientId,
        ),
      ).toBe(true);
      expect(
        (await store.exercises(q)).items.some((x) => x.id === exerciseId),
      ).toBe(true);
      expect((await store.templates('training', q)).total).toBe(1);
      expect((await store.templates('diet', q)).total).toBe(1);
    }
    for (const search of [
      suffix.toUpperCase() + '@EXAMPLE.COM',
      suffix.toLowerCase() + '@example.com',
    ])
      expect(
        (
          await store.clients({ page: 1, pageSize: 100, search }, new Date())
        ).items.some((x) => x.id === clientId),
      ).toBe(true);
  });
  it('preserves UTC milliseconds, Decimal weights and JSON measurements across Cairo midnight', async () => {
    const clock = new CairoClock();
    const moments = ['2026-11-28T21:59:59.999Z', '2026-11-28T22:00:00.000Z'];
    const dates = ['2026-11-28', '2026-11-29'];
    for (let i = 0; i < moments.length; i++) {
      const recordedAt = new Date(moments[i]);
      const localDate = clock.localDate(recordedAt);
      expect(localDate).toBe(dates[i]);
      const checkIn = await db.checkIn.create({
        data: {
          clientId,
          weight: 80.25,
          measurements: { waist: 72.35, chest: 100.5 },
          energy: 3,
          recordedAt,
          localDate,
        },
      });
      const read = await db.checkIn.findUniqueOrThrow({
        where: { id: checkIn.id },
      });
      expect(read.recordedAt.toISOString()).toBe(moments[i]);
      expect(read.weight).toBe(80.25);
      expect(read.measurements).toEqual({ waist: 72.35, chest: 100.5 });
      const result = await store.saveStrength(
        clientId,
        {
          planExerciseId: placementId,
          sets: [{ setNumber: 1, weightKg: 999.75, repetitions: 2 }],
        },
        recordedAt,
        localDate,
      );
      expect(typeof result).toBe('object');
      if (typeof result === 'string') throw new Error(result);
      expect(result.recordedAt.toISOString()).toBe(moments[i]);
      const set = await db.workoutSet.findFirstOrThrow({
        where: { workoutLogId: result.id },
      });
      expect(set.weightKg.toFixed(2)).toBe('999.75');
    }
    const [raw] = await db.$queryRaw<
      { stamp: string }[]
    >`SELECT DATE_FORMAT(recordedAt, '%Y-%m-%dT%H:%i:%s.%f') AS stamp FROM CheckIn WHERE clientId = ${clientId} ORDER BY recordedAt LIMIT 1`;
    expect(raw.stamp).toBe('2026-11-28T21:59:59.999000');
  });
  it('allows exactly one optimistic update and one training/diet choice at a shared version', async () => {
    const updates = await Promise.all(
      Array.from({ length: 5 }, () =>
        store.changeAccess(actor, clientId, 1, {
          status: 'Active',
          deactivatedAt: null,
        }),
      ),
    );
    expect(updates.filter(Boolean)).toHaveLength(1);
    for (const kind of ['training', 'diet'] as const) {
      const choices = await Promise.all(
        Array.from({ length: 5 }, () =>
          kind === 'training'
            ? store.chooseExercise(actor, clientId, placementId, null, 1, true)
            : store.chooseMeal(actor, clientId, mealId, optionId, 1, true),
        ),
      );
      expect(choices.filter((x) => x === 'ok')).toHaveLength(1);
      expect(choices.filter((x) => x === 'conflict')).toHaveLength(4);
      const client: Actor = { id: userId, role: 'Client', clientId };
      expect(
        kind === 'training'
          ? await store.chooseExercise(client, clientId, placementId, null, 2)
          : await store.chooseMeal(client, clientId, mealId, optionId, 2),
      ).toBe('locked');
    }
    expect(
      (await db.trainingPlan.findUniqueOrThrow({ where: { id: planId } }))
        .version,
    ).toBe(2);
    expect(
      (await db.dietPlan.findUniqueOrThrow({ where: { id: dietId } })).version,
    ).toBe(2);
  });
  it('permits one winner when a coach plan lock races a client selection', async () => {
    const client: Actor = { id: userId, role: 'Client', clientId };
    for (const kind of ['training', 'diet'] as const) {
      if (kind === 'training')
        await db.planExercise.update({
          where: { id: placementId },
          data: { choicesLocked: false },
        });
      else
        await db.clientMealSelection.update({
          where: { mealId },
          data: { locked: false },
        });
      const results = await Promise.all([
        store.lockPlan(actor, kind, clientId, true, 2),
        kind === 'training'
          ? store.chooseExercise(client, clientId, placementId, null, 2)
          : store.chooseMeal(client, clientId, mealId, optionId, 2),
      ]);
      expect(Number(results[0] === true) + Number(results[1] === 'ok')).toBe(1);
      const plan =
        kind === 'training'
          ? await db.trainingPlan.findUniqueOrThrow({ where: { id: planId } })
          : await db.dietPlan.findUniqueOrThrow({ where: { id: dietId } });
      expect(plan.version).toBe(3);
      expect(plan.choicesLocked).toBe(results[0]);
    }
  });
  it('waits for a coach lock and reads the committed selection before workout or strength insertion', async () => {
    const alternativeExercise = await db.exercise.create({
      data: {
        name: name + ' alternative',
        muscleGroup: 'legs',
        youtubeVideoId: 'abcdefghijk',
      },
    });
    const alternative = await db.exerciseAlternative.create({
      data: { planExerciseId: placementId, exerciseId: alternativeExercise.id },
    });
    try {
      for (const strength of [false, true]) {
        await db.trainingPlan.update({
          where: { id: planId },
          data: { choicesLocked: false },
        });
        await db.planExercise.update({
          where: { id: placementId },
          data: { choicesLocked: false },
        });
        let release!: () => void;
        let acquired!: () => void;
        const held = new Promise<void>((resolve) => {
          acquired = resolve;
        });
        const gate = new Promise<void>((resolve) => {
          release = resolve;
        });
        const blocker = db.$transaction(async (tx) => {
          await tx.trainingPlan.update({
            where: { id: planId },
            data: { choicesLocked: true },
          });
          acquired();
          await gate;
        });
        await held;
        let settled = false;
        const pending = (
          strength
            ? store.saveStrength(
                clientId,
                {
                  planExerciseId: placementId,
                  alternativeId: alternative.id,
                  sets: [{ setNumber: 1, weightKg: 80.25, repetitions: 8 }],
                },
                new Date(),
                '2026-11-29',
              )
            : store.logWorkout(
                clientId,
                placementId,
                alternative.id,
                new Date(),
                '2026-11-29',
              )
        ).finally(() => {
          settled = true;
        });
        try {
          await new Promise((resolve) => setTimeout(resolve, 150));
          expect(settled).toBe(false);
        } finally {
          release();
          await blocker;
        }
        expect(await pending).toBe('locked');
      }
    } finally {
      await db.exerciseAlternative.delete({ where: { id: alternative.id } });
      await db.exercise.delete({ where: { id: alternativeExercise.id } });
    }
  });
  it('serializes simultaneous rotations and leaves no active descendants after racing revocation', async () => {
    for (let round = 0; round < 5; round++) {
      const family = randomUUID();
      const expiresAt = new Date(Date.now() + 60000);
      const token = await db.refreshToken.create({
        data: { userId, family, expiresAt, tokenHash: randomUUID() },
      });
      const rotations = await Promise.all(
        Array.from({ length: 5 }, () =>
          store.rotateSession(
            token.id,
            { userId, family, expiresAt, tokenHash: randomUUID() },
            new Date(),
          ),
        ),
      );
      expect(rotations.filter(Boolean)).toHaveLength(1);
      const descendant = await db.refreshToken.findFirstOrThrow({
        where: { family, revokedAt: null },
      });
      await Promise.all([
        store.rotateSession(
          descendant.id,
          { userId, family, expiresAt, tokenHash: randomUUID() },
          new Date(),
        ),
        store.revokeFamily(family, new Date()),
      ]);
      expect(
        await db.refreshToken.count({ where: { family, revokedAt: null } }),
      ).toBe(0);
      expect(
        await store.rotateSession(
          token.id,
          { userId, family, expiresAt, tokenHash: randomUUID() },
          new Date(),
        ),
      ).toBe(false);
    }
  });
});
