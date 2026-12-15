import { isDeviceId } from './device-access.ts';
import { sensitivePhoneText } from './phone-alert.ts';
import {
  staffGroupCandidate,
  type StaffGroupCandidate,
} from './staff-group.ts';

export interface StaffGroupObservation {
  at: number;
  key: string;
  sender: string;
  suggestion: StaffGroupCandidate | null;
}
const invalid = () => Error('Check the selected staff group.');
const digest = (s: unknown): s is string =>
  typeof s === 'string' && /^[a-f0-9]{64}$/.test(s);

export async function staffGroupHash(...fields: string[]) {
  const bytes = new TextEncoder().encode(fields.join('\0'));
  return Array.from(
    new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)),
    (n) => n.toString(16).padStart(2, '0'),
  ).join('');
}

export async function parseStaffGroupCapture(input: unknown) {
  if (!input || typeof input !== 'object' || Array.isArray(input))
    throw invalid();
  const { v, action, deviceId, groupKey, key, sender, at, text } =
    input as Record<string, unknown>;
  if (v !== 1 || !isDeviceId(deviceId) || !digest(groupKey)) throw invalid();
  const fields = Object.keys(input).sort().join(',');
  if (
    action === 'staff-group-status' &&
    fields === 'action,deviceId,groupKey,v'
  ) {
    return { deviceId, groupKey, observation: null };
  }
  if (
    action !== 'staff-group-message' ||
    fields !== 'action,at,deviceId,groupKey,key,sender,text,v' ||
    typeof at !== 'number' ||
    !Number.isSafeInteger(at) ||
    at < 1 ||
    at > 253402300799999 ||
    typeof sender !== 'string' ||
    !/^\+[1-9][0-9]{6,14}$/.test(sender) ||
    typeof text !== 'string' ||
    !text ||
    text.trim() !== text ||
    text.length > 160 ||
    /[\p{C}\p{Zl}\p{Zp}]/u.test(text) ||
    sensitivePhoneText(text) ||
    !digest(key) ||
    key !==
      (await staffGroupHash('staff-group', groupKey, sender, String(at), text))
  )
    throw invalid();
  return {
    deviceId,
    groupKey,
    observation: { at, key, sender, suggestion: staffGroupCandidate(text) },
  };
}
