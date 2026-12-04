import { eq } from 'drizzle-orm';
import type { z } from 'zod';
import type { productCreate, productUpdate } from '@aiec/shared';
import { schema as s, type Executor } from '../db';
import { requirePerm, type Actor } from '../lib/actor';
import { audit } from '../lib/audit';
import { getVisible } from '../lib/records';
import { updateVersioned } from '../lib/transition';
import { defined, diff } from '../lib/util';

type Product = typeof s.productCatalog.$inferSelect;

export async function createProduct(tx: Executor, actor: Actor, input: z.infer<typeof productCreate>) {
  requirePerm(actor, 'catalog.manage');
  const [p] = await tx.insert(s.productCatalog).values({ orgId: actor.orgId, ...defined(input as any), createdBy: actor.userId, updatedBy: actor.userId } as any).returning();
  await audit(tx, actor, { action: 'product.create', recordType: 'product', recordId: p.id, after: { sku: p.sku, unitPrice: p.unitPrice } });
  return p;
}

/** Price changes apply to future quotations only; locked quotation versions keep their stored prices. */
export async function updateProduct(tx: Executor, actor: Actor, id: string, input: z.infer<typeof productUpdate>) {
  requirePerm(actor, 'catalog.manage');
  const before = await getVisible<Product>(tx, actor, 'product', id, { raw: true });
  const { version, ...rest } = input;
  const updated = await updateVersioned<Product>(tx, s.productCatalog, id, version, defined(rest as any), actor);
  const d = diff(before, updated);
  if (d.changed.length) await audit(tx, actor, { action: 'product.update', recordType: 'product', recordId: id, before: d.before, after: d.after });
  return updated;
}

export async function listActiveProducts(tx: Executor, orgId: string) {
  return tx.select().from(s.productCatalog).where(eq(s.productCatalog.orgId, orgId));
}
