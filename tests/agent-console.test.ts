import { beforeAll, beforeEach, afterAll, expect, it } from 'vitest';
import {
  request,
  remoteOperatorFixture,
  type RemoteFixture,
} from './remote-operator-fixture';
let f: RemoteFixture;
beforeAll(async () => {
  f = await remoteOperatorFixture();
}, 30000);
beforeEach(async () => {
  await f.reset();
  await f.call('start_shift', request());
});
afterAll(async () => {
  await f?.db.close();
});
it('completes one console revision without closing the shop source and can undo it', async () => {
  const ack = {
    ...request(),
    completion: { subject: 'chat', id: f.chat, revision: 1 },
  };
  const page = await f.call('next_tasks');
  expect(page.console).toMatchObject({
    completed: [],
    kitchen: [],
    agentJson: '"Shop operator"',
    rules: { paused: false },
  });
  for (const patch of [
    { subject: 'kitchen' },
    { subject: 'payment' },
    { revision: 2 },
    { id: f.other },
    { extra: 'override' },
  ])
    await expect(
      f.call('note', { ...ack, completion: { ...ack.completion, ...patch } }),
    ).rejects.toThrow();
  expect((await f.call('note', ack)).state).toBe('in_inbox');
  expect((await f.call('note', ack)).replayed).toBe(true);
  expect((await f.call('next_tasks')).console).toMatchObject({
    completed: [{ ...ack.completion, requestId: ack.requestId }],
  });
  await expect(f.call('note', { ...ack, ...request() })).rejects.toThrow();
  expect((await f.call('read_chat', { chatId: f.chat })).revision).toBe(1);
  expect(
    (await f.call('undo', { ...request(), originalId: ack.requestId })).state,
  ).toBe('withdrawn');
  expect((await f.call('next_tasks')).console).toMatchObject({ completed: [] });
});
it('cannot hide a pending human decision or modify a live source', async () => {
  const hold = await f.call('reply', f.reply());
  const data = {
    ...request(),
    completion: { subject: 'chat', id: f.chat, revision: 1 },
  };
  await expect(f.call('note', data)).rejects.toThrow();
  await f.call('hand_over', {
    ...request(),
    holdId: hold.id,
    note: 'Please assist.',
  });
  await f.db.query(
    'update public.inbox_items set revision=revision+1 where id=$1',
    [f.chat],
  );
  await expect(f.call('note', data)).rejects.toThrow();
  expect((await f.call('next_tasks')).console).toMatchObject({ completed: [] });
});
it('recovers only the approved original for the same agent until it is consumed', async () => {
  const args = f.reply();
  const hold = await f.call('reply', args);
  const lookup = { approvedId: hold.id };
  await expect(f.call('check', lookup)).rejects.toThrow();
  const [review] = (await f.read()).tasks;
  await f.callRaw(f.change(review, 'allow'));
  expect(await f.call('check', lookup)).toEqual({ op: 'reply', args });
  await expect(
    f.call('check', { ...lookup, message: 'edited' }),
  ).rejects.toThrow();
  await expect(
    f.call('reply', { ...args, message: 'edited' }),
  ).rejects.toThrow();
  await f.call('reply', args);
  await expect(f.call('check', lookup)).rejects.toThrow();
});
