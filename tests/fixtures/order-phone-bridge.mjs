// A private, line-delimited pipe to the existing synthetic HTTP + SQL service.
// The JVM sends only generated test identities. No hosted configuration is read.
import { randomBytes } from 'node:crypto';
import { createInterface } from 'node:readline';
import { startDeviceUiService } from './install-device-ui.mjs';

const id = () => '0000000000' + randomBytes(8).toString('hex').toUpperCase();
const server = await startDeviceUiService();
try {
  const config = server.config(1);
  const outlet = config.setup.outlet.id;
  const expected = {
    v: 1,
    businessId: config.setup.business.id,
    outletId: outlet,
    memberId: config.setup.owner.id,
    role: 'owner',
  };
  async function rpc(name, parameters = {}) {
    const response = await fetch(config.apiUrl + '/rest/v1/rpc/' + name, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer ' + config.jwt,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ p_outlet_id: outlet, ...parameters }),
    });
    if (!response.ok) throw Error('Check the synthetic shop.');
    return response.json();
  }
  const manage = (choice) => rpc('manage_service_pairing', {
    p_expected: expected, p_choice: choice,
  });
  const invite = id();
  const result = await manage({
    action: 'invite', id: invite, eventId: id(), kind: 'order-phone',
    name: 'Order phone', sources: ['whatsapp', 'bkash', 'calls', 'staff-group'],
  });
  const reply = (value) => process.stdout.write(JSON.stringify(value) + '\n');
  reply({code: result.invitations[0].code});
  for await (const line of createInterface({ input: process.stdin })) {
    const action = JSON.parse(line);
    if (action.approve) {
      const [{requests}] = (await manage(null)).invitations;
      if (requests.length !== 1 || requests[0].verification !== action.approve)
        throw Error('Pairing comparison failed.');
      await manage({
        action: 'approve', eventId: id(), id: invite,
        requestId: requests[0].id, verification: requests[0].verification,
      });
      await rpc('start_service', {p_expected:expected,p_id:id(),p_event_id:id()});
      await server.configureGroup();
      reply({approved:true});
    } else if (action.group) {
      reply(await server.groupReview(action.group === 'confirm'));
    } else if (action.inspect) {
      const state = await rpc('service_snapshot');
      reply(state.devices[0].report);
    } else if (action.inbox) {
      const page = await rpc('read_owner_task_page', {
        p_filter:'active',p_after_at:null,p_after_id:null,p_version:null,p_limit:50,
      });
      const target = page.tasks.find(t=>t.source==='payment')?.target;
      const result = target ? await rpc('read_payment_source', {p_payment_id:target.paymentId}) : null;
      reply({titles:page.tasks.map(t=>JSON.parse(t.titleJson)),payment:result?.source});
    } else if (action.revoke) {
      await manage({action:'revoke',id:action.revoke,eventId:id()});
      reply({revoked:true});
    } else {
      const endpoint=action.capture ? 'captures' : 'device-access';
      const response = await fetch(config.apiUrl + '/functions/v1/' + endpoint, {
        method:'POST',
        headers:{ Authorization:'Bearer '+action.token,'Content-Type':'application/json' },
        body:JSON.stringify(action.payload),
      });
      reply({status:response.status,body:await response.json()});
    }
  }
} finally {
  await server.close();
}
