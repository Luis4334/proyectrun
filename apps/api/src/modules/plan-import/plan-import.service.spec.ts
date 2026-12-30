import { NotFoundException } from '@nestjs/common';

import { SPORT_TYPE } from '@openathlete/shared';

import { PlanImportService } from './plan-import.service';

jest.mock('@garmin/fitsdk', () => ({}));
// Mastra's ESM providers cannot load in Jest: only the types are needed
jest.mock('src/modules/ai', () => ({
  AiModelResolverService: class {},
  AiService: class {},
}));
jest.mock('./pdf-text', () => ({ extractPdfText: jest.fn() }));

// eslint-disable-next-line @typescript-eslint/no-require-imports
const { extractPdfText } = require('./pdf-text');

const PDF = Buffer.from('%PDF-1.4 fake content');

function fakeRedis() {
  const map = new Map<string, string>();
  return {
    map,
    get: jest.fn(async (k: string) => map.get(k) ?? null),
    set: jest.fn(async (k: string, v: string) => void map.set(k, v)),
  };
}

function build() {
  const redis = fakeRedis();
  const queue = { client: Promise.resolve(redis) };
  const queues = { addPlanImportJob: jest.fn() };
  const resolver = {
    resolveForUser: jest.fn().mockResolvedValue({ provider: 'openai' }),
  };
  const ai = { generateObject: jest.fn() };
  const abilities = {
    getFor: jest.fn().mockResolvedValue({ can: jest.fn(() => true) }),
  };
  const events = {
    createEvent: jest
      .fn()
      .mockImplementation(async (_u, dto) => ({ eventId: dto.athleteId })),
  };
  const service = new PlanImportService(
    queue as never,
    queues as never,
    resolver as never,
    ai as never,
    abilities as never,
    events as never,
  );
  return { service, redis, queues, resolver, ai, abilities, events };
}

const coach = { userId: 7 } as never;

describe('PlanImportService.submit', () => {
  it('refuses a missing file', async () => {
    const { service } = build();
    await expect(service.submit(coach, undefined)).rejects.toThrow(
      'PDF_MISSING',
    );
  });

  it('refuses a file that is not a PDF', async () => {
    const { service } = build();
    await expect(
      service.submit(coach, {
        originalname: 'x.txt',
        buffer: Buffer.from('hello'),
      }),
    ).rejects.toThrow('PDF_INVALID');
  });

  it('stores the PDF and queues the extraction', async () => {
    const { service, redis, queues } = build();
    const result = await service.submit(coach, {
      originalname: 'plan.pdf',
      buffer: PDF,
    });
    expect(result.status).toBe('PROCESSING');
    expect(redis.map.has(`plan-import:${result.planImportId}:pdf`)).toBe(true);
    expect(queues.addPlanImportJob).toHaveBeenCalledWith(
      result.planImportId,
      7,
    );
  });
});

describe('PlanImportService.process', () => {
  it('marks an expired upload as failed', async () => {
    const { service, redis } = build();
    redis.map.set(
      'plan-import:id1:meta',
      JSON.stringify({ userId: 7, fileName: 'p.pdf' }),
    );
    redis.map.set(
      'plan-import:id1:state',
      JSON.stringify({ status: 'PROCESSING', errorCode: null, draft: null }),
    );
    await service.process('id1', 7);
    expect(JSON.parse(redis.map.get('plan-import:id1:state')!)).toMatchObject({
      status: 'FAILED',
      errorCode: 'PDF_EXPIRED',
    });
  });

  it('does not reprocess a draft that is ready', async () => {
    const { service, redis, ai } = build();
    redis.map.set(
      'plan-import:id2:meta',
      JSON.stringify({ userId: 7, fileName: 'p.pdf' }),
    );
    redis.map.set(
      'plan-import:id2:state',
      JSON.stringify({
        status: 'READY',
        errorCode: null,
        draft: { weeks: [] },
      }),
    );
    await service.process('id2', 7);
    expect(extractPdfText).not.toHaveBeenCalled();
    expect(ai.generateObject).not.toHaveBeenCalled();
  });
});

describe('PlanImportService.confirm', () => {
  const draft = {
    weeks: [
      {
        weekIndex: 0,
        sessions: [
          {
            dayOfWeek: 2,
            name: 'Fartlek',
            sport: SPORT_TYPE.RUNNING,
            description: '30 min fartlek',
            goalDuration: 1800,
          },
        ],
      },
      {
        weekIndex: 1,
        sessions: [
          {
            dayOfWeek: 7,
            name: 'Long run',
            sport: SPORT_TYPE.RUNNING,
            description: '90 min easy',
            goalDuration: 5400,
          },
        ],
      },
    ],
  };

  async function seed(redis: ReturnType<typeof fakeRedis>) {
    redis.map.set(
      'plan-import:c1:meta',
      JSON.stringify({ userId: 7, fileName: 'p.pdf' }),
    );
    redis.map.set(
      'plan-import:c1:state',
      JSON.stringify({ status: 'READY', errorCode: null, draft }),
    );
  }

  it('rejects another user’s import', async () => {
    const { service, redis } = build();
    await seed(redis);
    await expect(
      service.confirm({ userId: 9 } as never, 'c1', {
        startDate: '2030-01-06',
        athleteIds: [1],
        draft,
      }),
    ).rejects.toThrow(NotFoundException);
  });

  it('places week 0 day 2 and week 1 day 7 on the right dates', async () => {
    const { service, redis, events } = build();
    await seed(redis);
    const result = await service.confirm(coach, 'c1', {
      startDate: '2030-01-06', // a Monday
      athleteIds: [42],
      draft,
      time: '08:30',
      timeZone: 'UTC',
    });
    expect(result.athletes).toEqual([{ athleteId: 42, created: 2, failed: 0 }]);
    expect(result.eventIds).toHaveLength(2);
    const starts = events.createEvent.mock.calls.map(
      ([, dto]: [unknown, { startDate: Date; type: string; name: string }]) =>
        `${dto.startDate.toISOString()}|${dto.type}|${dto.name}`,
    );
    // 6 Jan + 1 day (Tuesday), then +7+6 days (Sunday of week 1)
    expect(starts).toEqual([
      '2030-01-07T08:30:00.000Z|TRAINING|Fartlek',
      '2030-01-19T08:30:00.000Z|TRAINING|Long run',
    ]);
  });

  it('counts sessions that fail validation per athlete', async () => {
    const { service, redis } = build();
    await seed(redis);
    const result = await service.confirm(coach, 'c1', {
      startDate: '2030-01-06',
      athleteIds: [42],
      draft: {
        weeks: [
          {
            weekIndex: 0,
            sessions: [
              { ...draft.weeks[0].sessions[0] },
              // No name: fails the createEvent schema
              { ...draft.weeks[0].sessions[0], name: '' },
            ],
          },
        ],
      },
    });
    expect(result.athletes).toEqual([{ athleteId: 42, created: 1, failed: 1 }]);
  });
});
