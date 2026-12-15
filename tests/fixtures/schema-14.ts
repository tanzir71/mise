// Frozen declarations through release 14. New stores and indexes must be created
// by the upgrade, never copied into the old fixture from the current database.
export const schema14Stores = {
  businesses: 'id',
  outlets: 'id,businessId',
  members: 'id,businessId',
  categories: 'id,outletId',
  items: 'id,outletId,categoryId',
  events:
    'id,outletId,at,command,customerId,orderId,[orderId+orderRevision],stockItemId,supplierId,[stockItemId+stockRevision],closingId,handoffId,handoffTopic,&[handoffId+handoffRevision],inboxId,&[inboxId+inboxRevision]',
  sales: 'id,outletId,createdAt,orderId',
  customers: 'id,businessId,phone,&[businessId+phone]',
  creditAccounts: 'id,outletId,customerId,&[outletId+customerId+currency]',
  creditEntries:
    'id,outletId,accountId,customerId,createdAt,saleId,eventId,orderId,refundId,&reversalOf,&[accountId+sequence]',
  orders:
    'id,outletId,status,customer.id,createdAt,&[outletId+sequence],&[outletId+number]',
  orderNotes: 'id,orderId,outletId,&[orderId+revision]',
  orderCommunications: 'id,orderId,outletId,&[orderId+revision]',
  orderRefunds: 'id,outletId,orderId,saleId,createdAt',
  stockItems: 'id,outletId,supplierId,category,&[outletId+activeKey]',
  stockMoves:
    'id,outletId,stockItemId,createdAt,countBatchId,&undoOf,&[stockItemId+revision]',
  suppliers: 'id,outletId',
  supplierMessages: 'id,outletId,supplierId,createdAt',
  dayClosings: 'id,outletId,day,&[outletId+activeKey]',
  purchases: 'id,outletId,supplierId,createdAt',
  inboxItems: 'id,outletId,createdAt,kind',
  cloudState: 'id',
  outbox: 'id,uploadId,&[uploadId+sequence],status',
  syncReads: 'id,source.targetHash,source.target.outletId',
  syncPages: '[readId+index],readId',
  syncRecords: '[readId+changeId],readId',
  operatorState: 'id',
  syncImages: '[readId+imageId],readId,source.target.targetHash',
} as const;
