import type { NextApiRequest, NextApiResponse } from 'next';
import { z } from 'zod';

import { prisma } from '~/server/db';

const TEST_EVENT_PREFIX = '[TEST]';

/**
 * Test-only API endpoint for managing test events
 * Only available in non-production environments
 */
const handler = async (req: NextApiRequest, res: NextApiResponse) => {
  // Only allow in non-production
  if (process.env.NODE_ENV === 'production') {
    return res.status(404).json({ error: 'Not found' });
  }

  if (req.method === 'DELETE') {
    // Clean all test events (can optionally delete all events with ?all=true)
    const deleteAll = req.query.all === 'true';

    const result = await prisma.event.deleteMany({
      where: deleteAll ? {} : { title: { startsWith: TEST_EVENT_PREFIX } },
    });
    return res.status(200).json({ deleted: result.count });
  }

  if (req.method === 'GET') {
    // Get all events for debugging
    const events = await prisma.event.findMany({
      select: {
        id: true,
        title: true,
        startTime: true,
        status: true,
        deletedAt: true,
      },
      orderBy: { startTime: 'asc' },
    });
    return res.status(200).json({ events, count: events.length });
  }

  if (req.method === 'PATCH') {
    // Soft-delete all events (hide them without permanent deletion)
    const result = await prisma.event.updateMany({
      where: { deletedAt: null },
      data: { deletedAt: new Date() },
    });
    return res.status(200).json({ hidden: result.count });
  }

  if (req.method === 'PUT') {
    // Restore all soft-deleted events (unhide them)
    const result = await prisma.event.updateMany({
      where: { deletedAt: { not: null } },
      data: { deletedAt: null },
    });
    return res.status(200).json({ restored: result.count });
  }

  if (req.method === 'POST') {
    // Create a test event
    const {
      daysFromNow = 1,
      durationHours = 1,
      hoursFromNow = null,
      title = null,
    } = z
      .object({
        daysFromNow: z.number().optional(),
        durationHours: z.number().optional(),
        hoursFromNow: z.number().nullish(),
        title: z.string().nullish(),
      })
      .parse(req.body);

    const now = new Date();
    let eventDate: Date;
    let eventTitle: string;

    if (hoursFromNow !== null) {
      // Create an ongoing event (hoursFromNow can be negative to start in the past)
      eventDate = new Date(now.getTime() + hoursFromNow * 3600000);
      eventTitle = title || `${TEST_EVENT_PREFIX} Ongoing Event`;
    } else {
      // Create a future event
      eventDate = new Date(now);
      eventDate.setDate(eventDate.getDate() + daysFromNow);
      eventDate.setHours(15, 0, 0, 0);
      eventTitle = title || `${TEST_EVENT_PREFIX} Tomorrow Event`;
    }

    const calendarId = `test-event-${Date.now()}-${Math.random().toString(36).substring(7)}`;

    const event = await prisma.event.create({
      data: {
        calendarId,
        title: eventTitle,
        description: 'A test event for E2E testing',
        location: 'Test Location',
        startTime: eventDate,
        endTime: new Date(eventDate.getTime() + durationHours * 3600000),
        timezone: 'Europe/Helsinki',
        allDay: false,
        status: 'confirmed',
      },
    });

    return res.status(201).json(event);
  }

  return res.status(405).json({ error: 'Method not allowed' });
};

export default handler;
