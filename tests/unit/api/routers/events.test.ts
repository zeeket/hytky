import { randomUUID } from 'node:crypto';

import type { NextApiRequest } from 'next';

import { appRouter } from '~/server/api/root';

/**
 * Events Router Unit Tests
 *
 * These tests verify internal API authentication for gcalservice endpoints.
 * Uses jest-prisma environment for automatic transaction rollback.
 */
describe('eventsRouter', () => {
  const prisma = jestPrisma.client;
  const INTERNAL_API_SECRET = process.env.INTERNAL_API_SECRET || 'test-secret';

  /**
   * Create a tRPC caller for testing internal service endpoints.
   * Supports passing Authorization header for internal API authentication.
   */
  const createInternalServiceCaller = (authHeader?: string) => {
    const ctx = {
      session: null,
      prisma: jestPrisma.client,
      req: {
        headers: {
          authorization: authHeader,
        },
      } as unknown as NextApiRequest,
    };
    return appRouter.createCaller(ctx);
  };

  describe('getSyncState', () => {
    it('should throw UNAUTHORIZED without Authorization header', async () => {
      const caller = createInternalServiceCaller();

      await expect(caller.events.getSyncState()).rejects.toMatchObject({
        code: 'UNAUTHORIZED',
        message: 'Invalid or missing internal API secret',
      });
    });

    it('should throw UNAUTHORIZED with invalid secret', async () => {
      const caller = createInternalServiceCaller('Bearer wrong-secret');

      await expect(caller.events.getSyncState()).rejects.toMatchObject({
        code: 'UNAUTHORIZED',
        message: 'Invalid or missing internal API secret',
      });
    });

    it('should throw UNAUTHORIZED with malformed Authorization header', async () => {
      const caller = createInternalServiceCaller('InvalidFormat');

      await expect(caller.events.getSyncState()).rejects.toMatchObject({
        code: 'UNAUTHORIZED',
        message: 'Invalid or missing internal API secret',
      });
    });

    it('should return sync state with valid secret', async () => {
      const caller = createInternalServiceCaller(
        `Bearer ${INTERNAL_API_SECRET}`
      );

      const result = await caller.events.getSyncState();

      // Result should be null if no sync state exists, or the sync state object
      expect(result === null || typeof result === 'object').toBe(true);
    });

    it('should return existing sync state', async () => {
      // Create sync state with the same calendarId that the procedure uses
      const calendarId = process.env.GOOGLE_CALENDAR_ID || 'default';

      // Delete any existing syncState first
      await prisma.syncState.deleteMany({
        where: { calendarId },
      });

      await prisma.syncState.create({
        data: {
          calendarId,
          syncToken: 'test-token-123',
          lastSyncAt: new Date(),
          lastSuccessAt: new Date(),
          errorCount: 0,
        },
      });

      const caller = createInternalServiceCaller(
        `Bearer ${INTERNAL_API_SECRET}`
      );
      const result = await caller.events.getSyncState();

      expect(result).toBeDefined();
      expect(result?.calendarId).toBe(calendarId);
      expect(result?.syncToken).toBe('test-token-123');
    });
  });

  describe('syncFromCalendar', () => {
    it('should throw UNAUTHORIZED without Authorization header', async () => {
      const caller = createInternalServiceCaller();

      await expect(
        caller.events.syncFromCalendar({
          events: [],
          syncToken: 'test-token',
        })
      ).rejects.toMatchObject({
        code: 'UNAUTHORIZED',
        message: 'Invalid or missing internal API secret',
      });
    });

    it('should throw UNAUTHORIZED with invalid secret', async () => {
      const caller = createInternalServiceCaller('Bearer wrong-secret');

      await expect(
        caller.events.syncFromCalendar({
          events: [],
          syncToken: 'test-token',
        })
      ).rejects.toMatchObject({
        code: 'UNAUTHORIZED',
        message: 'Invalid or missing internal API secret',
      });
    });

    it('should sync events with valid secret', async () => {
      const calendarId = randomUUID();
      const caller = createInternalServiceCaller(
        `Bearer ${INTERNAL_API_SECRET}`
      );

      const result = await caller.events.syncFromCalendar({
        events: [
          {
            calendarId,
            title: 'Test Event',
            description: 'Test description',
            location: 'Test location',
            startTime: new Date('2026-02-01T10:00:00Z').toISOString(),
            endTime: new Date('2026-02-01T11:00:00Z').toISOString(),
            timezone: 'UTC',
            allDay: false,
            status: 'confirmed',
          },
        ],
        syncToken: 'new-sync-token',
      });

      expect(result.success).toBe(true);
      expect(result.count).toBe(1);

      // Verify event was created
      const event = await prisma.event.findUnique({
        where: { calendarId },
      });

      expect(event).toBeDefined();
      expect(event?.title).toBe('Test Event');
      expect(event?.location).toBe('Test location');
      expect(event?.status).toBe('confirmed');
      expect(event?.deletedAt).toBeNull();
    });

    it('should update sync state', async () => {
      const caller = createInternalServiceCaller(
        `Bearer ${INTERNAL_API_SECRET}`
      );

      await caller.events.syncFromCalendar({
        events: [],
        syncToken: 'updated-token',
      });

      const syncState = await prisma.syncState.findUnique({
        where: { calendarId: process.env.GOOGLE_CALENDAR_ID || 'default' },
      });

      expect(syncState).toBeDefined();
      expect(syncState?.syncToken).toBe('updated-token');
      expect(syncState?.errorCount).toBe(0);
      expect(syncState?.lastError).toBeNull();
      expect(syncState?.lastSuccessAt).toBeDefined();
    });

    it('should mark cancelled events as deleted', async () => {
      const calendarId = randomUUID();
      const caller = createInternalServiceCaller(
        `Bearer ${INTERNAL_API_SECRET}`
      );

      await caller.events.syncFromCalendar({
        events: [
          {
            calendarId,
            title: 'Cancelled Event',
            startTime: new Date('2026-02-01T10:00:00Z').toISOString(),
            endTime: new Date('2026-02-01T11:00:00Z').toISOString(),
            timezone: 'UTC',
            allDay: false,
            status: 'cancelled',
          },
        ],
        syncToken: 'test-token',
      });

      const event = await prisma.event.findUnique({
        where: { calendarId },
      });

      expect(event).toBeDefined();
      expect(event?.status).toBe('cancelled');
      expect(event?.deletedAt).not.toBeNull();
    });

    it('should upsert events', async () => {
      const calendarId = randomUUID();
      // First create an event
      await prisma.event.create({
        data: {
          calendarId,
          title: 'Original Title',
          startTime: new Date('2026-02-01T10:00:00Z'),
          endTime: new Date('2026-02-01T11:00:00Z'),
          timezone: 'UTC',
          allDay: false,
          status: 'tentative',
        },
      });

      const caller = createInternalServiceCaller(
        `Bearer ${INTERNAL_API_SECRET}`
      );

      // Update the event
      await caller.events.syncFromCalendar({
        events: [
          {
            calendarId,
            title: 'Updated Title',
            description: 'Now with description',
            location: 'New location',
            startTime: new Date('2026-02-01T14:00:00Z').toISOString(),
            endTime: new Date('2026-02-01T15:00:00Z').toISOString(),
            timezone: 'Europe/Helsinki',
            allDay: false,
            status: 'confirmed',
          },
        ],
        syncToken: 'test-token',
      });

      const event = await prisma.event.findUnique({
        where: { calendarId },
      });

      expect(event).toBeDefined();
      expect(event?.title).toBe('Updated Title');
      expect(event?.description).toBe('Now with description');
      expect(event?.location).toBe('New location');
      expect(event?.timezone).toBe('Europe/Helsinki');
      expect(event?.status).toBe('confirmed');
    });
  });

  describe('recordSyncError', () => {
    it('should throw UNAUTHORIZED without Authorization header', async () => {
      const caller = createInternalServiceCaller();

      await expect(
        caller.events.recordSyncError({ error: 'Test error' })
      ).rejects.toMatchObject({
        code: 'UNAUTHORIZED',
        message: 'Invalid or missing internal API secret',
      });
    });

    it('should throw UNAUTHORIZED with invalid secret', async () => {
      const caller = createInternalServiceCaller('Bearer wrong-secret');

      await expect(
        caller.events.recordSyncError({ error: 'Test error' })
      ).rejects.toMatchObject({
        code: 'UNAUTHORIZED',
        message: 'Invalid or missing internal API secret',
      });
    });

    it('should record sync error with valid secret', async () => {
      const caller = createInternalServiceCaller(
        `Bearer ${INTERNAL_API_SECRET}`
      );

      const result = await caller.events.recordSyncError({
        error: 'Test sync error',
      });

      expect(result.success).toBe(true);

      const syncState = await prisma.syncState.findUnique({
        where: { calendarId: process.env.GOOGLE_CALENDAR_ID || 'default' },
      });

      expect(syncState).toBeDefined();
      expect(syncState?.lastError).toBe('Test sync error');
      expect(syncState?.errorCount).toBe(1);
    });

    it('should increment error count on multiple errors', async () => {
      const caller = createInternalServiceCaller(
        `Bearer ${INTERNAL_API_SECRET}`
      );

      await caller.events.recordSyncError({ error: 'Error 1' });
      await caller.events.recordSyncError({ error: 'Error 2' });
      await caller.events.recordSyncError({ error: 'Error 3' });

      const syncState = await prisma.syncState.findUnique({
        where: { calendarId: process.env.GOOGLE_CALENDAR_ID || 'default' },
      });

      expect(syncState?.errorCount).toBe(3);
      expect(syncState?.lastError).toBe('Error 3');
    });
  });

  it('counts all upcoming and ongoing events beyond the page limit', async () => {
    const caller = createInternalServiceCaller();
    const before = await caller.events.countUpcoming();
    const now = Date.now();
    const future = {
      title: 'Future event',
      startTime: new Date(now + 3600000),
      endTime: new Date(now + 7200000),
    };
    const ongoing = { ...future, startTime: new Date(now - 3600000) };

    await prisma.event.createMany({
      data: [
        ...Array.from({ length: 20 }, () => future),
        { ...ongoing, status: 'tentative', allDay: true },
        { ...ongoing, endTime: new Date(now - 1000) },
        { ...future, status: 'cancelled' },
        { ...future, deletedAt: new Date() },
      ].map((event) => ({ ...event, calendarId: randomUUID() })),
    });

    expect(await caller.events.countUpcoming()).toBe(before + 21);
  });

  describe('getUpcoming', () => {
    it('should return upcoming events without authentication', async () => {
      // This is a public procedure, no auth required
      const caller = createInternalServiceCaller();

      // Create some test events
      await prisma.event.createMany({
        data: [
          {
            calendarId: 'future-event-1',
            title: 'Future Event 1',
            startTime: new Date(Date.now() + 86400000), // +1 day
            endTime: new Date(Date.now() + 90000000),
            timezone: 'UTC',
            allDay: false,
            status: 'confirmed',
          },
          {
            calendarId: 'future-event-2',
            title: 'Future Event 2',
            startTime: new Date(Date.now() + 172800000), // +2 days
            endTime: new Date(Date.now() + 176400000),
            timezone: 'UTC',
            allDay: false,
            status: 'confirmed',
          },
          {
            calendarId: 'past-event',
            title: 'Past Event',
            startTime: new Date(Date.now() - 86400000), // -1 day
            endTime: new Date(Date.now() - 82800000),
            timezone: 'UTC',
            allDay: false,
            status: 'confirmed',
          },
        ],
      });

      const result = await caller.events.getUpcoming({
        limit: 10,
        includeAllDay: true,
      });

      expect(result.length).toBeGreaterThanOrEqual(2);
      // Should include upcoming events (startTime >= now)
      expect(result.some((e) => e.title === 'Future Event 1')).toBe(true);
      expect(result.some((e) => e.title === 'Future Event 2')).toBe(true);
      // Should NOT include past events (endTime < now)
      expect(result.some((e) => e.title === 'Past Event')).toBe(false);
    });

    it('should include ongoing events (started but not ended)', async () => {
      const caller = createInternalServiceCaller();
      const now = new Date();

      // Create an ongoing event (started 1 hour ago, ends in 1 hour)
      const ongoingStart = new Date(now.getTime() - 3600000); // -1 hour
      const ongoingEnd = new Date(now.getTime() + 3600000); // +1 hour

      await prisma.event.create({
        data: {
          calendarId: 'ongoing-event',
          title: 'Ongoing Event',
          startTime: ongoingStart,
          endTime: ongoingEnd,
          timezone: 'UTC',
          allDay: false,
          status: 'confirmed',
        },
      });

      // Create a future event
      await prisma.event.create({
        data: {
          calendarId: 'future-event',
          title: 'Future Event',
          startTime: new Date(now.getTime() + 86400000), // +1 day
          endTime: new Date(now.getTime() + 90000000),
          timezone: 'UTC',
          allDay: false,
          status: 'confirmed',
        },
      });

      const result = await caller.events.getUpcoming({
        limit: 10,
        includeAllDay: true,
      });

      // Should include the ongoing event
      expect(result.some((e) => e.title === 'Ongoing Event')).toBe(true);
      // Should include the future event
      expect(result.some((e) => e.title === 'Future Event')).toBe(true);

      // Ongoing event should come first (ordered by startTime ASC)
      const ongoingEvent = result.find((e) => e.title === 'Ongoing Event');
      const futureEvent = result.find((e) => e.title === 'Future Event');
      expect(ongoingEvent).toBeDefined();
      expect(futureEvent).toBeDefined();
      expect(new Date(ongoingEvent!.startTime).getTime()).toBeLessThanOrEqual(
        new Date(futureEvent!.startTime).getTime()
      );
    });

    it('should not include events that have ended', async () => {
      const caller = createInternalServiceCaller();
      const now = new Date();

      // Create an event that has ended (ended 1 hour ago)
      const endedStart = new Date(now.getTime() - 7200000); // -2 hours
      const endedEnd = new Date(now.getTime() - 3600000); // -1 hour

      await prisma.event.create({
        data: {
          calendarId: 'ended-event',
          title: 'Ended Event',
          startTime: endedStart,
          endTime: endedEnd,
          timezone: 'UTC',
          allDay: false,
          status: 'confirmed',
        },
      });

      const result = await caller.events.getUpcoming({
        limit: 10,
        includeAllDay: true,
      });

      // Should NOT include the ended event
      expect(result.some((e) => e.title === 'Ended Event')).toBe(false);
    });
  });
});
