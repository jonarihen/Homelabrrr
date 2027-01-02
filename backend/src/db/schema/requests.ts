// Part of the Drizzle PostgreSQL schema (what members ask for, and what they are
// told) — see docs/postgres-conventions.md.
import { pgTable, integer, text, timestamp, jsonb, index } from 'drizzle-orm/pg-core';
import { users } from './auth.ts';

// What a member asked an administrator for (utils/memberRequests.ts has the kinds).
export const memberRequests = pgTable(
  'member_requests',
  {
    id: integer('id').primaryKey().generatedByDefaultAsIdentity(),
    user_id: integer('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    kind: text('kind').notNull(),
    wanted: jsonb('wanted').$type<Record<string, any>>().notNull(),
    reason: text('reason').notNull().default(''),
    // The VM it is about, while it is open. An answered request keeps only the
    // name in `wanted`, so it never stands in the way of a host or a VM id.
    node: text('node'),
    vmid: integer('vmid'),
    state: text('state').notNull().default('open'), // open, approved, declined, withdrawn
    granted: jsonb('granted').$type<Record<string, any>>(),
    answer: text('answer').notNull().default(''),
    // Why the last attempt to approve it did not work.
    problem: text('problem').notNull().default(''),
    decided_by_user_id: integer('decided_by_user_id').references(() => users.id, { onDelete: 'set null' }),
    decided_at: timestamp('decided_at', { withTimezone: true, mode: 'date' }),
    created_at: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
  },
  (t) => [
    index('idx_member_requests_user').on(t.user_id, t.created_at),
    index('idx_member_requests_state').on(t.state),
    index('idx_member_requests_decider').on(t.decided_by_user_id),
  ],
);

// What a member still has to see on the overview: answers to their requests and
// changes to what they have. A row goes when they have seen it.
export const userNews = pgTable(
  'user_news',
  {
    id: integer('id').primaryKey().generatedByDefaultAsIdentity(),
    user_id: integer('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    title: text('title').notNull(),
    body: text('body').notNull().default(''),
    path: text('path').notNull().default(''), // the page of the portal it is about
    created_at: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
  },
  (t) => [index('idx_user_news_user').on(t.user_id)],
);
