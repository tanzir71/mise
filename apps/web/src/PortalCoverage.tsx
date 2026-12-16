import {ui,bangla} from './interface-language';
import { useEffect, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { Link } from 'react-router-dom';
import { db } from './data/db';
import { portalSource } from '@mise/core/orders';
import type { SetupSnapshot } from '@mise/core/models';
import {
  portalCoverageStatus,
  type PortalCoverage,
} from '@mise/core/portal-coverage';
import { serviceReportInterval } from '@mise/core/service-health';
import { useLiveOwner, type LiveOwner } from './use-live-owner';
import { assertLiveCommandReceipt } from './data/command-request';
import './portal-coverage.css';

function ReviewLink({ id, outlet }: { id: string; outlet: string }) {
  const ready = useLiveQuery(async () => {
    const order = await db.orders.get(id);
    return !!order && order.outletId === outlet && portalSource(order.source);
  }, [id, outlet]);
  if (ready === undefined) return null;
  return ready ? (
    <Link to={'/orders/' + id}>{ui("Review draft")}</Link>
  ) : (
    <Link to="/settings/sync">{ui("Sync to review")}</Link>
  );
}

export function QueueCoverage({ setup }: { setup: SetupSnapshot }) {
  const owner = useLiveOwner(setup);
  return owner.ready ? (
    <CoverageBanner
      key={owner.ready.ticket}
      owner={owner.ready}
      zone={setup.outlet.timezone}
    />
  ) : null;
}

export function CoverageBanner({
  owner,
  zone,
}: {
  owner: LiveOwner;
  zone: string;
}) {
  const [record, setRecord] = useState<{
    data: PortalCoverage;
    since: number;
    owner: LiveOwner;
  } | null>(null);
  const [, tick] = useState(0);
  useEffect(() => {
    let active = true,
      request: AbortController | undefined;
    const visible = () =>
      active &&
      owner.active() &&
      navigator.onLine &&
      document.visibilityState === 'visible';
    async function read() {
      if (!visible() || request) return;
      const controller = new AbortController(),
        since = performance.now();
      request = controller;
      try {
        const data = await owner.session.service.coverage(controller.signal);
        if (request !== controller || !visible()) return;
        assertLiveCommandReceipt(data);
        setRecord({ data, owner, since });
      } catch {
        if (active && request === controller) setRecord(null);
      } finally {
        if (request === controller) request = undefined;
      }
    }
    const reset = () => {
      request?.abort();
      request = undefined;
      setRecord(null);
      void read();
    };
    const poll = window.setInterval(() => void read(), serviceReportInterval);
    const clock = window.setInterval(() => {
      if (visible()) tick((n) => n + 1);
    }, 1000);
    window.addEventListener('online', reset);
    window.addEventListener('offline', reset);
    document.addEventListener('visibilitychange', reset);
    void read();
    return () => {
      active = false;
      request?.abort();
      window.clearInterval(poll);
      window.clearInterval(clock);
      window.removeEventListener('online', reset);
      window.removeEventListener('offline', reset);
      document.removeEventListener('visibilitychange', reset);
    };
  }, [owner]);
  if (!record || record.owner !== owner || !owner.active() || !navigator.onLine)
    return null;
  const status = portalCoverageStatus(
    record.data,
    performance.now() - record.since,
  );
  if (status.state === 'unavailable') return null;
  const time =
    status.state === 'complete'
      ? new Intl.DateTimeFormat(bangla?'bn-BD':'en-US', {
          hour: 'numeric',
          minute: '2-digit',
          timeZone: zone,
        })
          .format(status.at)
          .toLowerCase()
      : '';
  return (
    <div className="portal-coverage" role="status">
      {status.state === 'review' ? (
        <>
          <span>
            {status.count === 1
              ? ui("One missing order added as a draft")
              : status.count + (bangla?'টি বাদ পড়া অর্ডার খসড়ায় যোগ হয়েছে':' missing orders added as drafts')}
          </span>
          <ReviewLink
            key={status.orderId}
            id={status.orderId}
            outlet={record.data.snapshot.access.outletId}
          />
        </>
      ) : status.state === 'complete' ? (
        <>
          <span className="portal-checked">{ui("Nothing missed")}</span>
          <span>{ui("· Checked")} {time}</span>
        </>
      ) : (
        <>
          <span>{ui("Portal check incomplete")}</span>
          <Link to="/start">{ui("Check service")}</Link>
        </>
      )}
    </div>
  );
}
