import {ui} from './interface-language';
import { useEffect, useRef, useState } from 'react';
import { Button, Card } from '@mise/ui/primitives.tsx';
import { matchesPhoneVisit, phoneSetupAddress } from '@mise/core/phone-attendance';
import type { SharedDeviceCredential } from '@mise/core/device-access';
import type { ScreenJournalRecord } from '@mise/core/device-screen-state';

const site = () => location.origin + import.meta.env.BASE_URL;

export function OrderPhoneAddress({credential}: {credential: SharedDeviceCredential}) {
  const [manual, setManual] = useState('');
  const [note, setNote] = useState('');
  async function copy() {
    setManual('');
    try {
      const address = await phoneSetupAddress(site(), credential);
      try {
        await navigator.clipboard.writeText(address);
        setNote(ui("Copied. Paste it into I’m here on this order phone."));
      } catch {
        setManual(address);
        setNote(ui("Select and copy the complete address below."));
      }
    } catch {
      setNote(ui("Use the shop’s HTTPS app address to set up the order phone."));
    }
  }
  return <section className="screen-remove">
    <h2>{ui("Using this screen on the order phone?")}</h2>
    <p>{ui("Copy this browser’s address once. In the Android app, tap I’m here and paste it. Staff still need their own PIN.")}</p>
    <Button kind="secondary" onClick={() => void copy()}>{ui("Copy order phone address")}</Button>
    <p role="status">{note}</p>
    {manual && <textarea aria-label={ui("Order phone address")} rows={4} value={manual}
      readOnly onFocus={event => event.target.select()} />}
  </section>;
}

// Only a successful PIN in this foreground visit can unlock this route. An
// inherited or concurrently updated journal must never mount a staff view.
export function usePhoneCheckIn(saved: ScreenJournalRecord | null, hash: string, enabled: boolean) {
  const phone = /^screen\/check-in(?:\/|$)/.test(location.pathname.slice(import.meta.env.BASE_URL.length))
    || hash.startsWith('#mise-check-in=');
  const [checked, setChecked] = useState<{revision: string; valid: boolean}>();
  const [own, setOwn] = useState('');
  const generation = useRef(0);
  useEffect(() => {
    if (!phone || !saved) return;
    let active = true;
    const {state, revision} = saved;
    if (!enabled || !('credential' in state) || location.pathname !== import.meta.env.BASE_URL + 'screen/check-in') {
      setChecked({revision, valid: false});
      return;
    }
    void matchesPhoneVisit(site(), location.search, hash, state.credential)
      .catch(() => false)
      .then(valid => { if (active) setChecked({revision, valid}); });
    return () => { active = false; };
  }, [saved, phone, enabled, hash]);
  useEffect(() => {
    if (!phone) return;
    const lock = () => { generation.current++; setOwn(''); };
    const visibility = () => { if (document.hidden) lock(); };
    window.addEventListener('pagehide', lock);
    document.addEventListener('visibilitychange', visibility);
    return () => {
      window.removeEventListener('pagehide', lock);
      document.removeEventListener('visibilitychange', visibility);
    };
  }, [phone]);
  const valid = !phone || (!!saved && checked?.revision === saved.revision && checked.valid);
  const locked = saved?.state.phase === 'signed-in' &&
    (phone || saved.state.phoneVisit === true) && own !== saved.revision;
  return {
    phone, valid, locked, checking: phone && !!saved && checked?.revision !== saved.revision,
    startPin() {
      const attempt = generation.current;
      return (revision: string) => {
        if (phone && valid && generation.current === attempt && !document.hidden) setOwn(revision);
      };
    },
  };
}

export function CheckInGate({waiting, locked, empty, busy, error, retry}: {
  waiting: boolean; locked: boolean; empty: boolean; busy: boolean; error: string; retry: () => void;
}) {
  return <main className="shared-screen">
    <div className="shared-screen-layout"><Card className="screen-setup-card">
      <h1>{waiting ? ui("Checking this phone…") : locked ? ui("Use your own PIN") : ui("Open the paired browser")}</h1>
      {!waiting && (locked ? <>
        <p>{ui("Finish the previous sign-in on this screen before you check in. This won’t clock anyone out.")}</p>
        <Button disabled={busy} onClick={retry}>{ui("Sign out and use my PIN")}</Button>
      </> : empty ? <>
        <p>{ui("Ask the manager to pair this browser as a shared screen. Copy its order phone address, then reopen I’m here.")}</p>
        <a className="button button-secondary" href={import.meta.env.BASE_URL + 'screen/setup?flags=staffTeam'}>{ui("Set up this screen")}</a>
      </> : <p>{ui("Open I’m here again from the order phone. Check the shop address and use the browser your manager paired for this outlet.")}</p>)}
      {error && <p role="alert" className="device-error">{error}</p>}
      {!waiting && <p>{ui("Need help? Ask your manager to record your arrival in Team.")}</p>}
    </Card></div>
  </main>;
}
