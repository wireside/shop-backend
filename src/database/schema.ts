import { employeeRoles, staffRoles, type StaffPermission } from '../admin-auth/access';
import { sql } from 'drizzle-orm';
import {
  bigint, boolean, check, index, inet, integer, json, jsonb, pgTable, primaryKey,
  text, timestamp, unique, uniqueIndex, uuid, varchar,
} from 'drizzle-orm/pg-core';

export const employees = pgTable('employees', {
  id: uuid().defaultRandom().primaryKey(),
  email: text().notNull().unique('employees_email_key'),
  passwordHash: text('password_hash').notNull(),
  displayName: text('display_name'),
  active: boolean().notNull().default(true),
  role: text({ enum: employeeRoles }).notNull().default('employee'),
  permissions: text().array().$type<StaffPermission[]>().notNull().default(sql`'{}'::text[]`),
  sessionVersion: integer('session_version').notNull().default(0),
}, (table) => [
  check('employees_display_name_check', sql`
    ${table.displayName} IS NULL OR (btrim(${table.displayName}) = ${table.displayName} AND length(${table.displayName}) BETWEEN 1 AND 100)
  `),
  check('employees_email_check', sql`${table.email} = lower(${table.email})`),
  check('employees_role_check', sql`${table.role} IN ('super_user', 'admin', 'employee')`),
  check('employees_permissions_check', sql`
    ${table.permissions} <@ ARRAY['manage_products', 'manage_releases']::text[]
    AND (${table.role} = 'employee' OR cardinality(${table.permissions}) = 0)
  `),
  check('employees_owner_active_check', sql`${table.role} <> 'super_user' OR ${table.active}`),
  uniqueIndex('employees_single_owner_idx').on(table.role).where(sql`${table.role} = 'super_user'`),
]);

export const employeeInvitations = pgTable('employee_invitations', {
  id: uuid().defaultRandom().primaryKey(),
  email: text().notNull(),
  role: text({ enum: staffRoles }).notNull(),
  tokenHash: text('token_hash').notNull().unique('employee_invitations_token_hash_key'),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  acceptedAt: timestamp('accepted_at', { withTimezone: true }),
  revokedAt: timestamp('revoked_at', { withTimezone: true }),
  createdBy: uuid('created_by').references(() => employees.id, { onDelete: 'set null' }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  check('employee_invitations_email_check', sql`${table.email} = lower(${table.email})`),
  check('employee_invitations_role_check', sql`${table.role} IN ('admin', 'employee')`),
  uniqueIndex('employee_invitations_pending_email_idx').on(table.email)
    .where(sql`${table.acceptedAt} IS NULL AND ${table.revokedAt} IS NULL`),
]);

export const adminDevices = pgTable('admin_devices', {
  id: uuid().defaultRandom().primaryKey(),
  employeeId: uuid('employee_id').notNull().references(() => employees.id, { onDelete: 'cascade' }),
  employeeVersion: integer('employee_version').notNull(),
  tokenHash: text('token_hash').unique('admin_devices_token_hash_key'),
  previousTokenHash: text('previous_token_hash'),
  label: text(),
  lastSeenAt: timestamp('last_seen_at', { withTimezone: true }),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
}, (table) => [
  index('admin_devices_employee_idx').on(table.employeeId),
  index('admin_devices_previous_token_idx').on(table.previousTokenHash),
]);

export const adminSessions = pgTable('admin_sessions', {
  sid: varchar().primaryKey(),
  sess: json().notNull(),
  expire: timestamp({ precision: 6 }).notNull(),
}, (table) => [
  index('admin_sessions_expire_idx').on(table.expire),
  index('admin_sessions_device_idx').on(sql`(${table.sess}->>'deviceId')`),
]);

export const adminLoginLimits = pgTable('admin_login_limits', {
  address: inet().primaryKey(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  attempts: integer().notNull(),
}, (table) => [index('admin_login_limits_expiry_idx').on(table.expiresAt)]);

export const adminAudit = pgTable('admin_audit', {
  id: bigint({ mode: 'bigint' }).primaryKey().generatedAlwaysAsIdentity(),
  employeeId: uuid('employee_id').references(() => employees.id, { onDelete: 'set null' }),
  event: text().notNull(),
  entityId: uuid('entity_id').notNull(),
  requestId: uuid('request_id').notNull(),
  details: jsonb().$type<Record<string, unknown>>().notNull().default({}),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const categories = pgTable('categories', {
  id: uuid().defaultRandom().primaryKey(),
  slug: text().notNull().unique('categories_slug_key'),
  name: text().notNull(),
}, (table) => [
  check('categories_slug_check', sql`length(${table.slug}) <= 100 AND ${table.slug} ~ '^[a-z0-9]+(-[a-z0-9]+)*$'`),
  check('categories_name_check', sql`${table.name} = btrim(${table.name}) AND length(${table.name}) BETWEEN 1 AND 80`),
  uniqueIndex('categories_name_lower_idx').on(sql`lower(${table.name})`),
]);

export const products = pgTable('products', {
  id: uuid().defaultRandom().primaryKey(),
  slug: text().notNull().unique('products_slug_key'),
  name: text().notNull(),
  description: text().notNull(),
  imageUrl: text('image_url'),
  imageUrls: text('image_urls').array().notNull().default(sql`'{}'::text[]`),
  priceKopecks: integer('price_kopecks').notNull(),
  archived: boolean().notNull().default(false),
  version: integer().notNull().default(1),
  categoryId: uuid('category_id').references(() => categories.id),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  check('products_slug_check', sql`${table.slug} ~ '^[a-z0-9]+(-[a-z0-9]+)*$'`),
  check('products_name_check', sql`btrim(${table.name}) <> ''`),
  check('products_image_urls_count_check', sql`cardinality(${table.imageUrls}) <= 8`),
  check('products_price_kopecks_check', sql`${table.priceKopecks} > 0`),
  index('products_category_idx').on(table.categoryId).where(sql`${table.categoryId} IS NOT NULL`),
]);

export const productVariants = pgTable('product_variants', {
  productId: uuid('product_id').notNull().references(() => products.id, { onDelete: 'cascade' }),
  sku: text().notNull().unique('product_variants_sku_key'),
  size: text().notNull(),
  stock: integer().notNull(),
  position: integer().notNull(),
}, (table) => [
  primaryKey({ columns: [table.productId, table.position], name: 'product_variants_pkey' }),
  unique('product_variants_product_id_size_key').on(table.productId, table.size),
  check('product_variants_sku_check', sql`btrim(${table.sku}) <> ''`),
  check('product_variants_size_check', sql`btrim(${table.size}) <> ''`),
  check('product_variants_stock_check', sql`${table.stock} >= 0`),
  check('product_variants_position_check', sql`${table.position} >= 0`),
]);

export const releases = pgTable('releases', {
  id: uuid().defaultRandom().primaryKey(),
  title: text().notNull(),
  status: text({ enum: ['draft', 'scheduled', 'published'] }).notNull().default('draft'),
  scheduledAt: timestamp('scheduled_at', { withTimezone: true }),
  publishedAt: timestamp('published_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  check('releases_title_check', sql`btrim(${table.title}) <> ''`),
  check('releases_check', sql`
    (${table.status} = 'draft' AND ${table.scheduledAt} IS NULL AND ${table.publishedAt} IS NULL)
    OR (${table.status} = 'scheduled' AND ${table.scheduledAt} IS NOT NULL AND ${table.publishedAt} IS NULL)
    OR (${table.status} = 'published' AND ${table.publishedAt} IS NOT NULL)
  `),
  index('releases_public_idx').on(table.publishedAt.desc(), table.id).where(sql`${table.status} = 'published'`),
]);

export const releaseProducts = pgTable('release_products', {
  releaseId: uuid('release_id').notNull().references(() => releases.id),
  productId: uuid('product_id').notNull().unique('release_products_product_id_key').references(() => products.id),
  position: integer().notNull(),
}, (table) => [
  primaryKey({ columns: [table.releaseId, table.position], name: 'release_products_pkey' }),
  check('release_products_position_check', sql`${table.position} >= 0`),
]);

export const releasePublicationOutbox = pgTable('release_publication_outbox', {
  releaseId: uuid('release_id').primaryKey().references(() => releases.id),
  employeeId: uuid('employee_id').references(() => employees.id, { onDelete: 'set null' }),
  runAt: timestamp('run_at', { withTimezone: true }).notNull(),
  processedAt: timestamp('processed_at', { withTimezone: true }),
}, (table) => [
  index('release_publication_due_idx').on(table.runAt, table.releaseId).where(sql`${table.processedAt} IS NULL`),
]);

export const catalogRevision = pgTable('catalog_revision', {
  singleton: boolean().primaryKey().default(true),
  revision: bigint({ mode: 'bigint' }).notNull().default(0n),
}, (table) => [check('catalog_revision_singleton_check', sql`${table.singleton}`)]);
