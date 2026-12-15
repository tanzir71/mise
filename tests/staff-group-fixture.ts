import { ownerTasksFixture } from './owner-tasks-fixture';
import { deviceId } from './device-pairing-fixture';
import {
  deviceSecretHash,
  deviceVerification,
  newDeviceSecret,
} from '../packages/core/device-access';
import { staffGroupHash } from '../packages/core/staff-group-capture';
import { emptyStaffProfile } from '../packages/core/staff';
import { newInboxId } from '../packages/core/inbox';
import {
  createPhoneHandler,
  type PhoneAdmission,
} from '../supabase/functions/_shared/phone-capture-handler';

export const demoSender = '+8801700000001';
export const demoGroup = 'Shorshe Team';
export async function staffGroupFixture() {
  const f = await ownerTasksFixture();
  return staffGroupOn(f);
}
export async function staffGroupOn<
  T extends Pick<
    Awaited<ReturnType<typeof ownerTasksFixture>>,
    'scope' | 'db' | 'asRole' | 'seed'
  >,
>(f: T) {
  const service = 'select public.receive_staff_group($1,$2,$3,$4,$5) data';
  const manager = 'select public.manage_staff_group($1,$2,$3) data';
  const access = (
    choice: unknown = null,
    actor = 1,
    outlet = 11,
    scope = f.scope(actor, outlet),
  ) =>
    f.asRole<GroupPage>(actor, 'authenticated', manager, [
      deviceId(outlet),
      JSON.stringify(scope),
      choice === null ? null : JSON.stringify(choice),
    ]);
  const select = (
    title = demoGroup,
    previous: string | null = null,
    app = 'whatsapp',
  ) => ({ action: 'configure', eventId: newInboxId(), title, previous, app });
  const decide = (reportId: string, action = 'confirm') => ({
    action,
    eventId: newInboxId(),
    reportId,
  });
  const store: PhoneAdmission = {
    scope: async () => {
      throw Error('Group messages must not enter the customer lane');
    },
    accept: async () => {
      throw Error('Unexpected customer capture');
    },
    group: (proof, device, groupKey, observation, id) =>
      f.asRole(null, 'service_role', service, [
        proof,
        device,
        groupKey,
        observation === null ? null : JSON.stringify(observation),
        id,
      ]),
  };
  async function member(member = 104, phone = demoSender, enabled = true) {
    await f.db.query('update public.members set phone=$1 where id=$2', [
      phone,
      deviceId(member),
    ]);
    await f.db.query(
      'insert into private.staff_profiles values($1,$2,$3,$4,1,$5,1) on conflict (business_id,outlet_id,member_id) do update set profile=excluded.profile,revision=private.staff_profiles.revision+1',
      [
        deviceId(1),
        deviceId(11),
        deviceId(member),
        JSON.stringify({
          ...emptyStaffProfile(),
          whatsapp: true,
          methods: enabled ? ['group'] : [],
        }),
        newInboxId(),
      ],
    );
  }
  async function addItem(
    id = 511,
    name = 'Chicken',
    alias = 'মুরগি',
    outlet = 11,
  ) {
    const event = newInboxId();
    await f.db.query(
      `insert into public.events(id,business_id,outlet_id,actor_type,actor_id,command,before_data,after_data,at) values($1,$2,$3,'member',$4,'stock.create','null','{}',1)`,
      [event, deviceId(1), deviceId(outlet), deviceId(101)],
    );
    await f.db.query(
      `insert into public.stock_items(id,business_id,outlet_id,revision,name,name_local,unit,category,aliases,on_hand,target,pack_size,low_at,event_id,created_at,updated_at)
 values($1,$2,$3,1,$4,'""','"kg"','""',$5,12,20,1,2,$6,1,1)`,
      [
        deviceId(id),
        deviceId(1),
        deviceId(outlet),
        JSON.stringify(name),
        JSON.stringify([alias]),
        event,
      ],
    );
  }
  async function pair(actor = 1, outlet = 11, sources = ['staff-group']) {
    const id = newInboxId(),
      eventId = newInboxId(),
      device = newInboxId(),
      token = newDeviceSecret(),
      proof = await deviceSecretHash(token);
    const manage = (choice: unknown) =>
      f.asRole<{ invitations: { code: string }[] }>(
        actor,
        'authenticated',
        'select public.manage_service_pairing($1,$2,$3) data',
        [
          deviceId(outlet),
          JSON.stringify(f.scope(actor, outlet)),
          JSON.stringify(choice),
        ],
      );
    const invite = await manage({
      action: 'invite',
      kind: 'order-phone',
      id,
      eventId,
      name: 'Shop phone',
      sources,
    });
    await f.asRole(
      null,
      'service_role',
      'select public.claim_service_pairing($1,$2,$3,$4) data',
      [device, 'order-phone', invite.invitations[0].code, proof],
    );
    await manage({
      action: 'approve',
      id,
      eventId: newInboxId(),
      requestId: device,
      verification: deviceVerification(proof),
    });
    return {
      device,
      token,
      proof,
      eventId,
      revoke: () =>
        manage({ action: 'revoke', id: device, eventId: newInboxId() }),
    };
  }
  const groupKey = await staffGroupHash('whatsapp', demoGroup);
  async function message(
    deviceId: string,
    text: string,
    sender = demoSender,
    at = Date.now(),
    group = groupKey,
  ) {
    const key = await staffGroupHash(
      'staff-group',
      group,
      sender,
      String(at),
      text,
    );
    return {
      v: 1,
      action: 'staff-group-message',
      deviceId,
      groupKey: group,
      sender,
      at,
      text,
      key,
    };
  }
  const status = (deviceId: string) => ({
    v: 1,
    action: 'staff-group-status',
    deviceId,
    groupKey,
  });
  const send = (
    token: string,
    body: unknown,
    adapter = store,
    enabled = true,
    headers: Record<string, string> = {},
  ) =>
    createPhoneHandler(
      true,
      adapter,
      enabled,
    )(
      new Request('https://shop.invalid/functions/v1/captures', {
        method: 'POST',
        headers: {
          Authorization: 'Bearer ' + token,
          'Content-Type': 'application/json',
          ...headers,
        },
        body: JSON.stringify(body),
      }),
    );
  return {
    f,
    access,
    select,
    decide,
    store,
    member,
    addItem,
    pair,
    message,
    status,
    send,
    groupKey,
    service,
    manager,
    async seed() {
      await f.seed();
      await member();
      await addItem();
    },
  };
}
export interface GroupPage {
  revision: string | null;
  title: string;
  app: string;
  pending: number;
  eventId: string | null;
  reports: {
    id: string;
    kind: string;
    memberId: string;
    member: string;
    item: string | null;
    minutes: number | null;
    state: string;
    at: number;
    decisionId: string | null;
  }[];
}
