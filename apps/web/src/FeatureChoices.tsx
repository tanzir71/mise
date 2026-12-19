import { useState } from 'react';
import { Button } from '@mise/ui/primitives.tsx';
import { flagEnabled, type FeatureFlag } from '@mise/core/flags';
import { bangla } from './interface-language';
import './feature-choices.css';

type Choice = readonly [FeatureFlag, string, string, ...FeatureFlag[]];
const groups: readonly [string, string, readonly Choice[]][] = [
  [
    'On this device',
    'এই ডিভাইসে',
    [
      ['banglaUi', 'English and Bangla interface', 'ইংরেজি ও বাংলা ইন্টারফেস'],
      [
        'qrPosters',
        'QR posters and counter cards',
        'কিউআর পোস্টার ও কাউন্টার কার্ড',
      ],
      [
        'shareTarget',
        'Share text and images into Mise',
        'Mise-এ লেখা ও ছবি শেয়ার',
      ],
      ['ocr', 'Read images on this device', 'এই ডিভাইসে ছবি পড়া'],
      ['paymentText', 'Review payment messages', 'পেমেন্টের বার্তা পর্যালোচনা'],
      [
        'planning',
        'Staff cover and daily prep',
        'কর্মী ও দৈনিক প্রস্তুতির পরিকল্পনা',
      ],
      ['guests', 'Guests and follow-ups', 'ক্রেতা ও যোগাযোগ'],
      [
        'shopDispatch',
        'Online orders, couriers and returns',
        'অনলাইন অর্ডার, কুরিয়ার ও ফেরত',
      ],
    ],
  ],
  [
    'Connected shop',
    'সংযুক্ত দোকান',
    [
      ['cloudSetup', 'Connection and phone sign-in', 'সংযোগ ও ফোনে প্রবেশ'],
      [
        'cloudSync',
        'Join an outlet and sync devices',
        'শাখায় যোগ দিন ও ডিভাইস সিঙ্ক করুন',
        'cloudSetup',
      ],
      [
        'customerLinks',
        'Customer tracking links',
        'ক্রেতার ট্র্যাকিং লিংক',
        'cloudSetup',
      ],
      [
        'publicOrders',
        'Direct orders and checkout',
        'সরাসরি অর্ডার ও চেকআউট',
        'customerLinks',
      ],
      [
        'customerKhata',
        'Customer khata links',
        'ক্রেতার খাতার লিংক',
        'customerLinks',
      ],
      [
        'deviceAccess',
        'Pair shared screens',
        'শেয়ার করা স্ক্রিন যুক্ত করুন',
        'cloudSetup',
      ],
      [
        'kitchenScreen',
        'Kitchen and packing tickets',
        'রান্নাঘর ও প্যাকিং টিকিট',
        'deviceAccess',
      ],
      [
        'kitchenAlarms',
        'Kitchen alarms',
        'রান্নাঘরের সতর্কতা',
        'kitchenScreen',
        'ownerTasks',
      ],
      [
        'staffTeam',
        'Staff links and attendance',
        'কর্মীদের লিংক ও উপস্থিতি',
        'deviceAccess',
      ],
      [
        'staffGroup',
        'Staff group suggestions',
        'কর্মী গ্রুপের পরামর্শ',
        'staffTeam',
      ],
      ['performance', 'Team performance', 'দলের কাজের হিসাব', 'staffTeam'],
      [
        'liveStore',
        'Live store and outlets',
        'লাইভ দোকান ও শাখা',
        'cloudSetup',
      ],
      [
        'ownerTasks',
        'Inbox tasks and notifications',
        'ইনবক্সের কাজ ও বিজ্ঞপ্তি',
        'cloudSetup',
      ],
      [
        'startService',
        'Start service and device health',
        'সেবা চালু ও ডিভাইসের অবস্থা',
        'deviceAccess',
      ],
    ],
  ],
  [
    'Optional services',
    'ঐচ্ছিক সেবা',
    [
      [
        'visionRead',
        'Online image reader settings',
        'অনলাইনে ছবি পড়ার সেটিংস',
        'ocr',
        'cloudSetup',
      ],
      ['activityLog', 'Activity history', 'কাজের ইতিহাস', 'cloudSetup'],
      [
        'operatorControl',
        'Operator permissions',
        'অপারেটরের অনুমতি',
        'activityLog',
        'ownerTasks',
      ],
      [
        'agentSetup',
        'Connect an operator',
        'অপারেটর যুক্ত করুন',
        'operatorControl',
      ],
      ['agentConsole', 'Operator console', 'অপারেটর কনসোল', 'agentSetup'],
      [
        'builtinChecks',
        'Built-in shop checks',
        'দোকানের অন্তর্ভুক্ত যাচাই',
        'operatorControl',
      ],
    ],
  ],
];
const choices = groups.flatMap((group) => group[2]);
const key = 'mise.flags';
function expand(selected: Set<FeatureFlag>) {
  for (const name of selected) {
    const choice = choices.find((row) => row[0] === name);
    if (choice) {
      const [, , , ...required] = choice;
      required.forEach((dependency) => selected.add(dependency));
    }
  }
  return selected;
}

function ChoiceList({ disabled }: { disabled: boolean }) {
  const [original] = useState(() => {
    try {
      return localStorage.getItem(key) || '{}';
    } catch {
      return null;
    }
  });
  const [selected, setSelected] = useState(() =>
    expand(
      new Set(
        choices
          .filter(([name]) =>
            flagEnabled(name, location.search, original ?? ''),
          )
          .map(([name]) => name),
      ),
    ),
  );
  const [failed, setFailed] = useState(false);
  function toggle(name: FeatureFlag, on: boolean) {
    const next = new Set(selected);
    if (on) next.add(name);
    else next.delete(name);
    setSelected(expand(next));
  }
  function save() {
    try {
      if (original === null || (localStorage.getItem(key) || '{}') !== original)
        throw Error();
      const flags = JSON.parse(original);
      if (!flags || typeof flags !== 'object' || Array.isArray(flags))
        throw Error();
      for (const [name] of choices) {
        if (selected.has(name)) flags[name] = true;
        else delete flags[name];
      }
      localStorage.setItem(key, JSON.stringify(flags));
      const url = new URL(location.href);
      url.searchParams.delete('flags');
      if (url.href === location.href) location.reload();
      else location.replace(url.href);
    } catch {
      setFailed(true);
    }
  }
  return (
    <>
      <p>
        {bangla
          ? 'এগুলো এই ব্রাউজারের জন্য পরীক্ষামূলক সুবিধা। প্রয়োজনীয় সুবিধাগুলো একসঙ্গে চালু হবে। অ্যাকাউন্ট, সেবা ও অনুমতি আলাদাভাবে ঠিক করুন।'
          : 'These previews apply to this browser. Required options are selected together. Configure accounts, services and permissions separately.'}
      </p>
      <p>
        {bangla
          ? 'সুবিধা লুকালেও সংযোগ বিচ্ছিন্ন হবে না বা তথ্য মুছে যাবে না।'
          : 'Hiding a feature does not disconnect devices or erase data.'}
      </p>
      {groups.map(([en, bn, rows]) => (
        <fieldset key={en} disabled={disabled}>
          <legend>{bangla ? bn : en}</legend>
          {rows.map(([name, enLabel, bnLabel]) => {
            const requiredBy = choices.find(
              ([id, , , ...deps]) => selected.has(id) && deps.includes(name),
            );
            return (
              <label key={name}>
                <input
                  type="checkbox"
                  checked={selected.has(name)}
                  disabled={!!requiredBy}
                  onChange={(event) => toggle(name, event.target.checked)}
                />
                <span>
                  {bangla ? bnLabel : enLabel}
                  {requiredBy && (
                    <small>
                      {bangla
                        ? requiredBy[2] + ' এর জন্য প্রয়োজন'
                        : 'Required by ' + requiredBy[1]}
                    </small>
                  )}
                </span>
              </label>
            );
          })}
        </fieldset>
      ))}
      {disabled && (
        <p>
          {bangla
            ? 'আগে দোকানের পরিবর্তনগুলো সংরক্ষণ করুন।'
            : 'Save your shop changes first.'}
        </p>
      )}
      {failed && (
        <p role="alert">
          {bangla
            ? 'সেটিংস সংরক্ষণ করা যায়নি। ব্রাউজারের স্টোরেজ দেখে আবার পেজটি খুলুন।'
            : 'Could not save. Check browser storage and reopen this page.'}
        </p>
      )}
      <Button type="button" disabled={disabled} onClick={save}>
        {bangla ? 'সংরক্ষণ করে আবার খুলুন' : 'Save and reload'}
      </Button>
    </>
  );
}
export function FeatureChoices({ disabled = false }: { disabled?: boolean }) {
  const [open, setOpen] = useState(false);
  return (
    <details
      className="feature-choices"
      onToggle={(event) => setOpen(event.currentTarget.open)}
    >
      <summary>
        {bangla
          ? 'এই ডিভাইসের সুবিধাগুলো বেছে নিন'
          : 'Choose features on this device'}
      </summary>
      {open && <ChoiceList disabled={disabled} />}
    </details>
  );
}
