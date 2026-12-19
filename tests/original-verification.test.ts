import {expect, it, vi} from 'vitest';
import {originalCopyHandler} from '../supabase/functions/_shared/original-copy-handler';

const origin = 'https://shop.test';
const outlet = '0'.repeat(26);
const id = '1'.repeat(26);

async function verify(options: {limit?:number; denyAfter?:number; stall?:boolean; stop?:boolean} = {}) {
  const calls: string[] = [];
  const controller = new AbortController();
  let steps = 0;
  const handler = originalCopyHandler(new Set([origin]), {
    async rpc(jwt, op, selected, copy, body) {
      expect([jwt,selected,copy]).toEqual(['user.1.signature',outlet,id]);
      calls.push(op);
      if (op === 'admit') {
        expect(body).toEqual({operation:'verify'});
        return steps < (options.denyAfter ?? Infinity);
      }
      expect(op).toBe('verify');
      expect(body).toEqual({});
      steps++;
      if (options.stop) controller.abort();
      const queued = options.limit ?? 24;
      return {done: steps === queued, queued, checked: options.stall ? 1 : steps, bytes:steps*8};
    }
  });
  const response = await handler(new Request(origin + '/copy', {
    method:'POST',body:'{}',signal:controller.signal,
    headers: {
      Origin:origin,'Content-Type':'application/json',Authorization:'Bearer user.1.signature',
      'X-Mise-Original-Action':'verify','X-Mise-Original-Id':id,'X-Mise-Original-Outlet':outlet
    }
  }));
  return {status:response.status,calls,result:await response.json()};
}

it('returns the completed frontier after a separate admission for each level and never finishes a copy',async () => {
  const run = await verify({limit:3});
  expect(run.status).toBe(200);
  expect(run.result).toEqual({done:true,queued:3,checked:3,bytes:24});
  expect(run.calls).toEqual(['admit','verify','admit','verify','admit','verify']);
});

it('returns bounded progress for the next request',async () => {
  const run = await verify();
  expect(run.result).toEqual({done:false,queued:24,checked:10,bytes:80});
  expect(run.calls).toHaveLength(20);
});

it('stops after the time budget even with steps remaining',async () => {
  const time = vi.spyOn(performance,'now').mockReturnValueOnce(1).mockReturnValue(2002);
  try {
    const run = await verify();
    expect(run.calls).toEqual(['admit','verify']);
    expect(run.result).toMatchObject({done:false,checked:1});
  } finally { time.mockRestore(); }
});

it('losing access in the middle stops the next verification',async () => {
  const run = await verify({denyAfter:1});
  expect(run.status).toBe(403);
  expect(run.calls).toEqual(['admit','verify','admit']);
});

it('a disconnected caller never triggers another step',async () => {
  const run = await verify({stop:true});
  expect(run.status).toBe(503);
  expect(run.calls).toEqual(['admit','verify']);
});

it('does not keep invoking a stalled verification',async () => {
  const run = await verify({stall:true});
  expect(run.status).toBe(503);
  expect(run.calls).toEqual(['admit','verify','admit','verify']);
});
