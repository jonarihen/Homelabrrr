import { boolean, index, integer, jsonb, pgTable, text, timestamp } from 'drizzle-orm/pg-core';
import { users } from './auth.ts';

// The SMTP server the portal sends through. One row (id 1). `password` is
// encrypted at rest and listed for key rotation in db/init.ts.
export const mailConfig = pgTable('mail_config', {
  id: integer('id').primaryKey().default(1),
  enabled: boolean('enabled').notNull().default(false),
  host: text('host').notNull().default(''),
  port: integer('port').notNull().default(587),
  security: text('security').notNull().default('starttls'), // starttls | tls
  username: text('username').notNull().default(''),
  password: text('password').notNull().default(''),
  from_address: text('from_address').notNull().default(''),
  from_name: text('from_name').notNull().default('Homelabrrr'),
  updated_at: timestamp('updated_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
});

// Where a user gets mail. `address` is only ever set after its owner typed the
// code that was sent to it; until then it waits in `pending_address`.
export const userEmails = pgTable('user_emails', {
  user_id: integer('user_id').primaryKey().references(() => users.id, { onDelete: 'cascade' }),
  address: text('address'),
  verified_at: timestamp('verified_at', { withTimezone: true, mode: 'date' }),
  pending_address: text('pending_address'),
  code_hash: text('code_hash'),
  code_expires_at: timestamp('code_expires_at', { withTimezone: true, mode: 'date' }),
  code_attempts: integer('code_attempts').notNull().default(0),
  // Only what the user changed; utils/mailTopics.ts has the defaults.
  topics: jsonb('topics').notNull().default({}),
});

// Mail waiting to go out, so a restart or an unreachable server loses nothing.
export const mailOutbox = pgTable(
  'mail_outbox',
  {
    id: integer('id').primaryKey().generatedByDefaultAsIdentity(),
    user_id: integer('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    // The event it is about; the hourly limit is counted per kind.
    kind: text('kind').notNull(),
    // Checked again when it goes out, in case the user switched it off meanwhile.
    topic: text('topic').notNull(),
    subject: text('subject').notNull(),
    text: text('text').notNull(),
    html: text('html').notNull(),
    status: text('status').notNull().default('queued'), // queued | sent | failed | dropped
    attempts: integer('attempts').notNull().default(0),
    next_attempt_at: timestamp('next_attempt_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
    last_error: text('last_error').notNull().default(''),
    created_at: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
  },
  (t) => [
    index('idx_mail_outbox_due').on(t.status, t.next_attempt_at),
    index('idx_mail_outbox_user').on(t.user_id, t.kind, t.created_at),
  ]
);
