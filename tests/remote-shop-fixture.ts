import { deviceId as id } from './device-pairing-fixture';
import { request, type RemoteFixture } from './remote-operator-fixture';
export async function shopData(
  f: RemoteFixture,
  grants: Record<string, string> = {
    order: 'alone',
    status: 'alone',
    stock: 'alone',
  },
  business = 'restaurant',
) {
  await f.manage(1, 'ask', 0, 0, grants);
  await f.db.query(
    'update public.businesses set business_type=$1 where id=$2',
    [business, id(1)],
  );
  await f.db.query(
    `insert into public.items(id,business_id,outlet_id,name,price,unit,available,created_at,updated_at)
 values($1,$2,$3,'"Rice"',700,'"kg"',true,1,1)`,
    [id(601), id(1), id(11)],
  );
  await f.db.query(
    `insert into public.events(id,business_id,outlet_id,actor_type,actor_id,command,before_data,after_data,at)
 values($1,$2,$3,'member',$4,'supplier.create','null','{}',1)`,
    [id(604), id(1), id(11), id(101)],
  );
  await f.db.query(
    `insert into public.suppliers(id,business_id,outlet_id,revision,name,note,event_id,created_at,updated_at)
 values($1,$2,$3,1,'"Shop supplier"','""',$4,1,1)`,
    [id(602), id(1), id(11), id(604)],
  );
  await f.db.query(
    `insert into public.stock_items(id,business_id,outlet_id,revision,name,name_local,unit,category,aliases,on_hand,target,pack_size,low_at,supplier_id,event_id,created_at,updated_at)
 values($1,$2,$3,1,'"Rice"','""','"kg"','""','[]',2,20,1,1,$4,$5,1,1)`,
    [id(603), id(1), id(11), id(602), id(604)],
  );
}
export const orderArgs = (chatId: string) => ({
  ...request(),
  chatId,
  revision: 1,
  name: 'Customer',
  phone: '',
  type: 'delivery',
  address: 'Road 8',
  deliveryFee: 100,
  currency: 'BDT',
  lines: [{ itemId: id(601), quantity: 1, unitPrice: 700 }],
});
export const stockArgs = () => ({
  ...request(),
  stockId: id(603),
  revision: 1,
  reason: 'used',
  quantity: 0.25,
  note: 'Prep',
});
