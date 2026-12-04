import { bigint, integer, timestamp, uuid } from 'drizzle-orm/pg-core';

export const pk = () => uuid('id').primaryKey().defaultRandom();
export const ts = (name: string) => timestamp(name, { withTimezone: true, mode: 'date' });
export const money = (name: string) => bigint(name, { mode: 'number' });

/** created/updated timestamps + actor columns, used on every business table. */
export const audited = () => ({
  createdAt: ts('created_at').notNull().defaultNow(),
  updatedAt: ts('updated_at').notNull().defaultNow(),
  createdBy: uuid('created_by'),
  updatedBy: uuid('updated_by'),
});

/** Optimistic-concurrency version; every update must supply the version it was based on. */
export const versioned = () => ({ version: integer('version').notNull().default(1) });

export const softDelete = () => ({ deletedAt: ts('deleted_at') });
