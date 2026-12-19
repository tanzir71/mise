import type { Express } from 'express';
import express from 'express';
import { z } from 'zod';
import { ulid, type Access } from './access.js';
import { invoke, permitted, type Command, type Operation } from './tools.js';

const payload = z.strictObject({
  op: z.string(),
  agentId: ulid.optional(),
  shiftId: ulid.nullable().optional(),
  args: z.record(z.string(), z.unknown()),
});
const completion = z.strictObject({
  requestId: ulid,
  completion: z.strictObject({
    id: ulid,
    revision: z.number().int().nonnegative().safe(),
    subject: z.enum(['chat', 'kitchen', 'payment']),
  }),
});
const buttons = new Set<Operation>([
  'start_shift',
  'end_shift',
  'read_chat',
  'reply',
  'create_order',
  'match_payment',
  'ask_human',
  'undo',
  'hand_over',
  'note',
]);

// The sign-in proxy injects the OAuth Authorization header on the private
// upstream hop. Never issue a browser key or fall back to an owner session.
export function registerConsole(
  app: Express,
  origin: string,
  command: Command,
  verify: (header: string | undefined) => Promise<Access>,
) {
  app.post(
    '/agent/commands',
    express.json({ limit: '24kb', inflate: false }),
    async (req, res) => {
      if (
        req.headers.origin !== origin ||
        req.headers['x-mise-console'] !== '1' ||
        !req.is('application/json')
      ) {
        res.status(403).end();
        return;
      }
      const controller = new AbortController();
      res.once('close', () => controller.abort());
      const signal = controller.signal;
      const access = await verify(req.headers.authorization).catch(() => null);
      if (!access) {
        res.status(401).end();
        return;
      }
      try {
        const { op, args, agentId, shiftId } = payload.parse(req.body);
        const available = await permitted(command, access, signal);
        if (
          !['ping', 'next_tasks'].every((n) =>
            available.includes(n as Operation),
          )
        )
          throw Error();
        const allowed = available.filter((n) => buttons.has(n));
        if (op === 'view' && Object.keys(args).length === 0) {
          const status = await invoke(command, access, 'ping', {}, signal);
          if (!status.shiftId || status.paused) {
            res.json({ allowed, status, queue: null });
            return;
          }
          const q = await invoke(command, access, 'next_tasks', {}, signal);
          const panel = q.console as Record<string, unknown>;
          if (!panel) throw Error();
          await access.current();
          res.json({
            allowed,
            status,
            queue: {
              currency: q.currency,
              holds: q.holds,
              console: {
                ...panel,
                kitchen: allowed.includes('ask_human') ? panel.kitchen : [],
                orderPhone: allowed.includes('ask_human')
                  ? access.orderPhone
                  : null,
              },
              chats: allowed.includes('read_chat') ? q.chats : [],
              catalogue: allowed.includes('create_order') ? q.catalogue : [],
              payments: allowed.includes('match_payment') ? q.payments : [],
            },
          });
          return;
        }
        if (op !== 'resume' && !allowed.includes(op as Operation))
          throw Error();
        const status = await invoke(command, access, 'ping', {}, signal);
        if (
          !agentId ||
          status.agentId !== agentId ||
          status.shiftId !== shiftId
        )
          throw Error();
        if (op === 'resume') {
          const { requestId } = z.strictObject({ requestId: ulid }).parse(args);
          if (!shiftId || status.paused) throw Error();
          const approved = await command(
            access,
            'check',
            { approvedId: requestId },
            signal,
          );
          const original = approved.op as Operation;
          if (
            !approved.args || typeof approved.args !== 'object' ||
            !('requestId' in approved.args) ||
            approved.args.requestId !== requestId ||
            !allowed.includes(original) ||
            !['reply', 'create_order', 'match_payment', 'undo'].includes(
              original,
            )
          )
            throw Error();
          res.json(
            await invoke(command, access, original, approved.args, signal),
          );
          return;
        }
        if (op === 'note' && 'completion' in args) {
          const data = completion.parse(args);
          const required = {
            chat: 'read_chat',
            payment: 'match_payment',
            kitchen: 'ask_human',
          } as const;
          if (!allowed.includes(required[data.completion.subject]))
            throw Error();
          res.json(await command(access, op, data, signal));
          return;
        }
        res.json(await invoke(command, access, op as Operation, args, signal));
      } catch {
        res.status(403).end();
      }
    },
  );
}
