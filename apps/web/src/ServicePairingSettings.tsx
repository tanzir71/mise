import {ui,productLabel} from './interface-language';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import QRCode from 'qrcode';
import { Button, Card } from '@mise/ui/primitives.tsx';
import { MiseIcon } from '@mise/ui/MiseIcon.tsx';
import type { CloudConnection } from '@mise/core/cloud-connection';
import { newInboxId } from '@mise/core/inbox';
import { deviceLabel } from '@mise/core/device-access';
import {
  serviceSources,
  serviceSourceNames,
  type CompanionKind,
  type ServiceSource,
} from '@mise/core/service-health';
import type {
  ServiceInvitation,
  ServicePairingChange,
  ServicePairingView,
} from '@mise/core/service-pairing';
import {
  assertLiveCommandReceipt,
  CommandRequestError,
} from './data/command-request';
import type { ServicePairingAdmin } from './data/service-pairing-admin';
import './service-pairing.css';

type Props = { pairing: ServicePairingAdmin; config: CloudConnection };
const channels = (sources: ServiceSource[]) =>
  sources.map((s) => productLabel(serviceSourceNames[s])).join(' · ');
const label = (kind: CompanionKind) =>
  kind === 'extension' ? ui("Shop PC") : ui("Order phone");

function OrderPhoneCode({
  code,
  config,
}: {
  code: string;
  config: CloudConnection;
}) {
  const [qr, setQr] = useState('');
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let current = true;
    // This payload contains only public connection settings and the short-lived
    // invitation. It is drawn locally, never put in a URL or a shared image.
    const data = JSON.stringify({
      v: 1,
      kind: 'order-phone',
      connection: config,
      code,
    });
    void QRCode.toDataURL(data, {
      width: 232,
      margin: 4,
      errorCorrectionLevel: 'M',
    })
      .then((value) => {
        if (current) setQr(value);
      })
      .catch(() => {
        if (current) setFailed(true);
      });
    return () => {
      current = false;
    };
  }, [code, config]);
  return (
    <>
      {qr ? (
        <img
          className="service-phone-qr"
          alt={ui("One-time order phone pairing code")}
          width="232"
          height="232"
          src={qr}
        />
      ) : null}
      <p>
        {failed
          ? ui("Couldn’t draw this QR. Enter the code on the order phone.")
          : ui("Scan this QR in Mise on the order phone.")}
      </p>
      <details>
        <summary>{ui("Enter the code by hand")}</summary>
        <code>{code}</code>
      </details>
    </>
  );
}
function Invitation({
  invite,
  config,
  at,
  save,
  disabled,
}: {
  invite: ServiceInvitation;
  config: CloudConnection;
  at: number;
  save: (change: ServicePairingChange) => void;
  disabled: boolean;
}) {
  const [compared, setCompared] = useState('');
  const seconds = Math.max(0, Math.ceil((invite.expiresAt - at) / 1000));
  return (
    <div className="service-invite">
      <h3>{invite.name}</h3>
      <p>{channels(invite.sources)}</p>
      {seconds > 0 ? (
        <>
          {invite.kind === 'extension' ? (
            <>
              <p>{ui("Enter this code in the Mise extension on the shop PC.")}</p>
              <output
                className="service-pair-code"
                aria-label={ui("Shop PC pairing code")}
              >
                <span>{invite.code.slice(0, 3)}</span>
                <span>{invite.code.slice(3)}</span>
              </output>
            </>
          ) : (
            <OrderPhoneCode code={invite.code} config={config} />
          )}
          <p>
            {ui("Expires in")} {Math.floor(seconds / 60)} {ui("min")} {seconds % 60} {ui("sec. Keep this code private.")}
          </p>
          {invite.requests.length === 0 ? (
            <p>
              {ui("Waiting for the device. Choose Check requests after entering the code.")}
            </p>
          ) : null}
          {invite.requests.map((r) => {
            const identity = r.id + '-' + r.verification;
            return (
              <div className="service-compare" key={identity}>
                <strong>{r.verification}</strong>
                <label>
                  <input
                    type="checkbox"
                    checked={compared === identity}
                    disabled={disabled}
                    onChange={(e) =>
                      setCompared(e.target.checked ? identity : '')
                    }
                  />
                  {ui("All four groups match on the")}{' '}
                  {invite.kind === 'extension' ? ui("shop PC") : ui("order phone")}
                </label>
                <Button
                  disabled={disabled || compared !== identity}
                  onClick={() =>
                    save({
                      action: 'approve',
                      id: invite.id,
                      eventId: newInboxId(),
                      requestId: r.id,
                      verification: r.verification,
                    })
                  }
                >
                  {ui("Approve device")}
                </Button>
              </div>
            );
          })}
          <Button
            kind="ghost"
            disabled={disabled}
            onClick={() =>
              save({ action: 'cancel', id: invite.id, eventId: newInboxId() })
            }
          >
            {ui("Cancel invitation")}
          </Button>
        </>
      ) : (
        <p>{ui("Invitation expired. Check requests to create a new one.")}</p>
      )}
    </div>
  );
}

function PairingPane({ pairing, config }: Props) {
  const [kind, setKind] = useState<CompanionKind>('extension');
  const [name, setName] = useState('Shop PC');
  const [sources, setSources] = useState<ServiceSource[]>([]);
  const [sample, setSample] = useState<{
    view: ServicePairingView;
    since: number;
    api: ServicePairingAdmin;
  } | null>(null);
  const [feedback, setFeedback] = useState('');
  const [busy, setBusy] = useState(false);
  const [retry, setRetry] = useState<ServicePairingChange | null>(null);
  const [revoking, setRevoking] = useState('');
  const [, tick] = useState(0);
  const request = useRef<AbortController | null>(null);
  const active = useRef<ServicePairingAdmin | null>(null);
  const view = sample?.api === pairing ? sample.view : null;
  const at =
    view && sample
      ? view.snapshot.at + Math.max(0, performance.now() - sample.since)
      : 0;
  async function load(change: ServicePairingChange | null) {
    if (
      request.current ||
      active.current !== pairing ||
      document.hidden ||
      !navigator.onLine
    )
      return;
    const controller = new AbortController();
    request.current = controller;
    const current = () =>
      active.current === pairing &&
      request.current === controller &&
      !controller.signal.aborted;
    setBusy(true);
    setFeedback('');
    setRevoking('');
    const since = performance.now();
    try {
      if (change && view) assertLiveCommandReceipt(view);
      const next = await pairing(change, controller.signal);
      if (!current()) return;
      assertLiveCommandReceipt(next);
      setSample({ view: next, since, api: pairing });
      setRetry(null);
      if (change?.action === 'invite') setSources([]);
      if (change) setFeedback(ui("Device list updated."));
    } catch (error) {
      if (!current()) return;
      setSample(null);
      const auth =
        error instanceof CommandRequestError && error.kind === 'auth';
      setRetry(auth ? null : change);
      setFeedback(
        auth
          ? ui("Sign in again to manage devices.")
          : change
            ? ui("Change unconfirmed. Check requests or retry this exact change.")
            : ui("Couldn’t load pairing information. Check your connection and try again."),
      );
    } finally {
      if (current()) {
        request.current = null;
        setBusy(false);
      }
    }
  }
  useEffect(() => {
    active.current = pairing;
    const reset = () => {
      request.current?.abort();
      request.current = null;
      setBusy(false);
      setRetry(null);
      setSample(null);
      setRevoking('');
      setFeedback('');
      if (!document.hidden && navigator.onLine) void load(null);
    };
    reset();
    const timer = window.setInterval(() => {
      if (!document.hidden) tick((v) => v + 1);
    }, 1000);
    document.addEventListener('visibilitychange', reset);
    window.addEventListener('offline', reset);
    window.addEventListener('online', reset);
    return () => {
      active.current = null;
      request.current?.abort();
      request.current = null;
      document.removeEventListener('visibilitychange', reset);
      window.removeEventListener('offline', reset);
      window.removeEventListener('online', reset);
      window.clearInterval(timer);
    };
  }, [pairing]);
  const disabled = busy || !view;
  const invite = (e: FormEvent) => {
    e.preventDefault();
    if (disabled || !sources.length) return;
    try {
      void load({
        action: 'invite',
        kind,
        name: deviceLabel(name),
        sources,
        id: newInboxId(),
        eventId: newInboxId(),
      });
    } catch {
      setFeedback(ui("Choose a device name of up to 80 characters."));
    }
  };
  const devices =
    view?.snapshot.devices.filter(
      (d) => d.kind === 'extension' || d.kind === 'order-phone',
    ) ?? [];
  return (
    <>
      <div className="device-actions">
        <Button
          disabled={busy}
          kind="secondary"
          onClick={() => void load(null)}
        >
          {ui("Check requests")}
        </Button>
        {retry ? (
          <Button disabled={busy} onClick={() => void load(retry)}>
            {ui("Retry change")}
          </Button>
        ) : null}
      </div>
      <p role="status">{busy ? ui("Checking this outlet…") : feedback}</p>
      {view ? (
        <div className="service-pairing-columns">
          <div>
            <h3>{ui("Connect a device")}</h3>
            <form onSubmit={invite}>
              <fieldset disabled={disabled}>
                <label>
                  {ui("Device type")}
                  <select
                    value={kind}
                    onChange={(e) => {
                      const next =
                        e.target.value === 'extension'
                          ? 'extension'
                          : 'order-phone';
                      setKind(next);
                      setName(label(next));
                      setSources([]);
                    }}
                  >
                    <option value="extension">{ui("Shop PC")}</option>
                    <option value="order-phone">{ui("Order phone")}</option>
                  </select>
                </label>
                <label>
                  {ui("Device name")}
                  <input
                    required
                    maxLength={80}
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                  />
                </label>
                <fieldset className="service-channels">
                  <legend>{ui("Channels to connect")}</legend>
                  {serviceSources[kind].map((source) => (
                    <label key={source}>
                      <input
                        type="checkbox"
                        checked={sources.includes(source)}
                        onChange={(e) =>
                          setSources(
                            e.target.checked
                              ? [...sources, source]
                              : sources.filter((s) => s !== source),
                          )
                        }
                      />
                      {productLabel(serviceSourceNames[source])}
                    </label>
                  ))}
                </fieldset>
                {view.invitations.some((i) => i.kind === kind) ? (
                  <p>
                    {ui("Finish or cancel the open invitation for this device type first.")}
                  </p>
                ) : (
                  <Button
                    type="submit"
                    disabled={!sources.length || !name.trim()}
                  >
                    {kind === 'extension'
                      ? ui("Create PC code")
                      : ui("Create phone QR")}
                  </Button>
                )}
              </fieldset>
            </form>
          </div>
          <div>
            {view.invitations.map((invite) => (
              <Invitation
                invite={invite}
                config={config}
                at={at}
                save={(change) => void load(change)}
                key={invite.id}
                disabled={disabled}
              />
            ))}
            <h3>{ui("Connected devices")}</h3>
            {devices.length === 0 ? (
              <p>{ui("No shop PC or order phone is paired with this outlet.")}</p>
            ) : null}
            <ul className="device-list">
              {devices.map((d) => (
                <li key={d.id}>
                  <div>
                    <strong dir="auto">{d.name}</strong>
                    <p>{channels(d.sources)}</p>
                    <p>
                      {d.expiresAt <= at ? ui("Pairing expired") : ui("Paired")} ·{' '}
                      {d.id.slice(-6)}
                    </p>
                  </div>
                  {revoking === d.id ? (
                    <div>
                      <p>
                        {ui("Stop this device from receiving requests and sending reports?")}
                      </p>
                      <div className="device-actions">
                        <Button
                          disabled={disabled}
                          onClick={() =>
                            void load({
                              action: 'revoke',
                              id: d.id,
                              eventId: newInboxId(),
                            })
                          }
                        >
                          {ui("Revoke access")}
                        </Button>
                        <Button
                          kind="ghost"
                          disabled={disabled}
                          onClick={() => setRevoking('')}
                        >
                          {ui("Keep device")}
                        </Button>
                      </div>
                    </div>
                  ) : (
                    <Button
                      kind="secondary"
                      disabled={disabled}
                      onClick={() => setRevoking(d.id)}
                    >
                      {ui("Revoke")}
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          </div>
        </div>
      ) : null}
    </>
  );
}
export function ServicePairingSettings(props: Props) {
  const [open, setOpen] = useState(false);
  return (
    <Card className="app-panel service-pairing">
      <div className="service-pairing-intro">
        <div>
          <h2>{ui("Shop PCs and order phones")}</h2>
          <p>
            {ui("Choose the channels each device can report. Approve a request only after comparing both screens.")}
          </p>
        </div>
        <Button
          kind="secondary"
          aria-expanded={open}
          onClick={() => setOpen((v) => !v)}
        >
          <MiseIcon name="link" size={16} />
          {open ? ui("Close pairing") : ui("Manage devices")}
        </Button>
      </div>
      {open ? <PairingPane {...props} /> : null}
    </Card>
  );
}
