import { parseCloudConnection } from '../../../packages/core/cloud-connection';
import {
  portalTarget,
  type OrderPortal,
  type PortalTarget,
  type PortalRecipe,
} from '../../../packages/core/portal-recipe';
import { serviceReportAge, serviceReportLifetime } from '../../../packages/core/service-health';
import {
  AccessEnded,
  beginPairing,
  checkPairing,
  visitDesk,
  type Assigned,
  type Enrollment,
} from './companion';
import { fetchPortalRecipe } from './fetch-recipe';
import { deliverOrders } from './deliver-orders';
import { newInboxId } from '../../../packages/core/inbox';
import {
  portalCheckDue,
  type PortalCheckTime,
} from '../../../packages/core/portal-coverage';
import { checkInterval, checkUpdate, setupAddress } from './updates';
import type { PortalRead, readPortal } from './read-portal';
import type { Action, PanelState, PortalStatus } from './protocol';

import { siteBoard, siteRecipe } from '../../../packages/core/site-recipe';
const alarm = 'check-service';
const init = chrome.storage.local.setAccessLevel({
  accessLevel: 'TRUSTED_CONTEXTS',
});
const persist = (account: Enrollment) => chrome.storage.local.set({ account });
const origin = (url: string) => {
  const u = new URL(url);
  return u.protocol + '//' + u.hostname + '/*';
};
const allowed = (url: string) =>
  chrome.permissions.contains({ origins: [origin(url)] });
interface Live {
  deviceId: string;
  tabs: Partial<Record<OrderPortal, number>>;
  group?: number;
  request?: string;
  running: boolean;
  reports: PortalStatus[];
  checkedAt?: number;
  comparisons?: Partial<Record<OrderPortal, PortalCheckTime>>;
}
async function live(pc: Assigned): Promise<Live> {
  const record = (await chrome.storage.session.get('live')).live as
    Live | undefined;
  return record?.deviceId === pc.id
    ? record
    : { tabs: {}, running: false, reports: [], deviceId: pc.id };
}
function describe(pc: Assigned, current: Live, message = ''): PanelState {
  const fresh =
    current.checkedAt &&
    Date.now() >= current.checkedAt &&
    Date.now() - current.checkedAt < serviceReportLifetime;
  return {
    state: 'paired',
    expiresAt: pc.expiresAt,
    sources: pc.sources,
    targets: pc.targets,
    site: pc.site,
    paused: pc.paused,
    imports: !!pc.imports,
    updates: pc.updates,
    reports: fresh ? current.reports : [],
    checkedAt: fresh ? current.checkedAt : undefined,
    message,
  };
}
async function releaseTab(pc: Assigned, current: Live, source: OrderPortal) {
  const id = current.tabs[source];
  const target = pc.targets[source];
  if (id === undefined || !target) return;
  const tab = await chrome.tabs.get(id).catch(() => undefined);
  if (tab && (tab.pendingUrl ?? tab.url) === target.url)
    await chrome.tabs.update(id, { autoDiscardable: true }).catch(() => {});
}
async function forget(pc?: Enrollment) {
  await chrome.alarms.clear(alarm);
  if (pc?.state === 'paired') {
    const current = await live(pc);
    for (const source of pc.sources) await releaseTab(pc, current, source);
  }
  await chrome.storage.session.remove('live');
  await chrome.storage.local.remove('account');
  if (pc) {
    const urls = [
      pc.connection.apiUrl,
      ...(pc.state === 'paired' && pc.site ? [pc.site.board] : []),
      ...(pc.state === 'paired' && pc.updates ? [pc.updates.setup] : []),
      ...(pc.state === 'paired'
        ? Object.values(pc.targets).map((t) => t.url)
        : []),
    ];
    await chrome.permissions
      .remove({ origins: [...new Set(urls.map(origin))] })
      .catch(() => false);
  }
}
async function inspect(
  tabId: number,
  target: PortalTarget,
  recipe: PortalRecipe,
): Promise<PortalRead> {
  const where = { tabId, frameIds: [0] };
  await chrome.scripting.executeScript({ target: where, files: ['reader.js'] });
  const [result] = await chrome.scripting.executeScript({
    target: where,
    func: (approval: PortalTarget, layout: PortalRecipe) => {
      const reader = (
        globalThis as typeof globalThis & {
          MisePortal: { readPortal: typeof readPortal };
        }
      ).MisePortal;
      return reader.readPortal(document, location.href, approval, layout);
    },
    args: [target, recipe],
  });
  if (!result?.result) throw Error('Recheck portal');
  return result.result;
}
async function boardTab(target: PortalTarget, current: Live, open: boolean) {
  const old = current.tabs[target.source];
  let tab =
    old !== undefined
      ? await chrome.tabs.get(old).catch(() => undefined)
      : undefined;
  if (tab && (tab.pendingUrl ?? tab.url) !== target.url) {
    // Never repurpose a tab after a redirect, sign-in or manual navigation.
    if (!open) return null;
    tab = undefined;
  }
  if (!tab && open) {
    tab = await chrome.tabs.create({ url: target.url, active: false });
    if (tab.id === undefined) return null;
    current.tabs[target.source] = tab.id;
    await chrome.storage.session.set({ live: current });
  }
  if (!tab || tab.id === undefined) return null;
  if (open) {
    await chrome.tabs.update(tab.id, { autoDiscardable: false });
    const existing =
      current.group === undefined
        ? undefined
        : await chrome.tabGroups.get(current.group).catch(() => undefined);
    if (
      !existing ||
      existing.windowId !== tab.windowId ||
      tab.groupId !== existing.id
    ) {
      const groupId =
        existing?.windowId === tab.windowId ? existing.id : undefined;
      current.group = await chrome.tabs.group({
        tabIds: [tab.id],
        ...(groupId === undefined ? {} : { groupId }),
      });
      await chrome.tabGroups.update(current.group, {
        title: 'Mise · portals',
        color: 'grey',
        collapsed: false,
      });
      await chrome.storage.session.set({ live: current });
    }
  }
  return tab;
}

async function runSource(
  pc: Assigned,
  current: Live,
  source: OrderPortal,
  mayOpen: () => boolean,
  requestId: string | null,
  serverTime: number,
): Promise<PortalStatus> {
  const target = pc.targets[source],
    stopped: PortalStatus = { source, state: 'stopped', orders: [] };
  if (!target || !(await allowed(target.url))) return stopped;
  try {
    const recipe = await fetchPortalRecipe(
      pc.connection,
      pc,
      target,
      pc.recipes[source],
    );
    if (!recipe) return { ...stopped, state: 'recipe-broken' };
    if (pc.recipes[source]?.revision !== recipe.revision) {
      pc.recipes[source] = recipe;
      await persist(pc);
    }
    if (pc.expiresAt <= Date.now()) return stopped;
    const tab = await boardTab(target, current, mayOpen());
    if (!tab || tab.id === undefined) return stopped;
    if (tab.status === 'loading' || tab.pendingUrl)
      return { ...stopped, state: 'opening' };
    if (tab.url !== target.url || tab.discarded) return stopped;
    const result = await inspect(tab.id, target, recipe);
    const report = { source, state: result.state, orders: result.orders };
    if (result.state !== 'listening' || !pc.imports) return report;
    if (!requestId) return { ...report, issue: 'start' };
    try {
      const batch = {
        v: 1 as const,
        source,
        revision: result.revision,
        requestId,
        orders: result.orders,
      };
      const now = { requestId, revision: result.revision, at: serverTime };
      const when = portalCheckDue(current.comparisons?.[source], now);
      // Seed a newly started board through normal delivery. Later checks use
      // the original observations before ordinary import can hide a gap.
      const delivered = await deliverOrders(
        pc,
        batch,
        fetch,
        when === 'due' ? newInboxId() : undefined,
      );
      if (when === 'initial')
        await deliverOrders(pc, batch, fetch, newInboxId());
      if (when !== 'wait') {
        current.comparisons ??= {};
        current.comparisons[source] = now;
      }
      return { ...report, delivered };
    } catch {
      // The transaction may have succeeded even if its receipt did not arrive.
      return { ...report, issue: 'unconfirmed' };
    }
  } catch {
    return { ...stopped, state: 'recipe-broken' };
  }
}
async function refresh(pc: Assigned, manual: boolean): Promise<PanelState> {
  const current = await live(pc);
  if (!(await allowed(pc.connection.apiUrl))) throw new AccessEnded();
  const began = {since: performance.now(), wall: Date.now()};
  const age = () => serviceReportAge(began);
  const requireFresh = () => {
    if (age() >= serviceReportLifetime) throw Error('Check the portals again.');
  };
  const { command, requestId, at } = await visitDesk(pc, null);
  requireFresh();
  const freshCommand =
    command?.action === 'open-tabs' &&
    current.request !== command.id &&
    at - command.at + age() < serviceReportLifetime;
  const open = !pc.paused && (manual || freshCommand);
  if (open) current.running = true;
  if (pc.paused) current.running = false;
  const reports: PortalStatus[] = [];
  for (const source of pc.sources) {
    requireFresh();
    if (current.running)
      reports.push(
        await runSource(
          pc,
          current,
          source,
          () =>
            manual ||
            !!(
              open &&
              command &&
              at - command.at + age() <
                serviceReportLifetime
            ),
          freshCommand || requestId === current.request ? requestId : null,
          at,
        ),
      );
    else reports.push({ source, state: 'stopped', orders: [] });
  }
  if (freshCommand && command) current.request = command.id;
  // Empty boards require a verified acknowledgement too. An unknown reply
  // or commercial change always sends the manager back to manual review.
  requireFresh();
  await visitDesk(pc, {
    requestId,
    state: pc.paused ? 'stopped' : 'ready',
    sources: reports.map((r) => ({
      source: r.source,
      state:
        r.state === 'listening' &&
        (!r.delivered || r.delivered.some((d) => d.state === 'changed'))
          ? 'stopped'
          : r.state,
    })),
  });
  requireFresh();
  current.reports = reports;
  current.checkedAt = began.wall;
  await chrome.storage.session.set({ live: current });
  return describe(pc, current);
}

async function dispatch(
  message: Action | { action: 'alarm' },
): Promise<PanelState> {
  await init;
  let pc = (await chrome.storage.local.get('account')).account as
    Enrollment | undefined;
  try {
    if (message.action === 'disconnect') {
      await forget(pc);
      return {
        state: 'setup',
        message: 'Disconnected. Revoke this PC in Mise too.',
      };
    }
    if (message.action === 'pair' && !pc) {
      const config = parseCloudConnection(message.connection);
      if (!(await allowed(config.apiUrl))) throw new AccessEnded();
      pc = await beginPairing(config, message.code);
      await persist(pc);
    }
    if (!pc) return { state: 'setup', message: '' };
    if (pc.expiresAt !== undefined && pc.expiresAt <= Date.now())
      throw new AccessEnded();
    if (pc.state === 'pending') {
      if (message.action === 'approval' || message.action === 'pair') {
        pc = await checkPairing(pc);
        await persist(pc);
        if (pc.state === 'paired')
          await chrome.alarms.create(alarm, { periodInMinutes: 0.5 });
      }
      if (pc.state === 'pending')
        return {
          state: 'pending',
          comparison: pc.comparison,
          expiresAt: pc.expiresAt,
          message: '',
        };
    }
    const current = await live(pc);
    switch (message.action) {
      case 'site-clear': {
        const old = pc.site;
        if (old) {
          delete pc.site;
          await persist(pc);
          if (
            !Object.values(pc.targets).some(
              (t) => origin(t.url) === origin(old.board),
            ) &&
            (!pc.updates || origin(pc.updates.setup) !== origin(old.board)) &&
            origin(pc.connection.apiUrl) !== origin(old.board)
          )
            await chrome.permissions
              .remove({ origins: [origin(old.board)] })
              .catch(() => false);
        }
        return describe(pc, current, 'Website removed.');
      }
      case 'site-access':
      case 'site-save': {
        const board = siteBoard(message.board);
        const blocked =
          origin(board) === origin(pc.connection.apiUrl) ||
          Object.values(pc.targets).some(
            (t) => origin(t.url) === origin(board),
          ) ||
          (pc.updates && origin(pc.updates.setup) === origin(board));
        if (
          pc.paused ||
          blocked ||
          (pc.site && pc.site.board !== board) ||
          !(await allowed(pc.connection.apiUrl)) ||
          !(await allowed(board))
        )
          return describe(pc, current);
        await visitDesk(pc, null);
        if (pc.expiresAt <= Date.now()) throw new AccessEnded();
        if (message.action === 'site-save') {
          const next = siteRecipe(message.recipe);
          if (pc.site || next.board !== board) throw Error('Check website.');
          pc.site = next;
          await persist(pc);
        }
        return { ...describe(pc, current), siteAllowed: true };
      }
      case 'courier-access': {
        if (pc.paused || !(await allowed(pc.connection.apiUrl)))
          return describe(pc, current);
        await visitDesk(pc, null);
        return { ...describe(pc, current), courierAllowed: true };
      }
      case 'allow': {
        const target = portalTarget(message.target);
        if (
          !pc.sources.includes(target.source) ||
          pc.targets[target.source] ||
          (pc.site && origin(pc.site.board) === origin(target.url)) ||
          origin(target.url) === origin(pc.connection.apiUrl) ||
          !(await allowed(target.url))
        )
          throw Error('Check access.');
        pc.targets[target.source] = target;
        pc.imports = false;
        await persist(pc);
        return describe(
          pc,
          current,
          'Portal added. Choose Check portals to preview it.',
        );
      }
      case 'remove': {
        const source = message.source;
        if (!pc.sources.includes(source)) throw Error('Check source.');
        const old = pc.targets[source];
        pc.imports = false;
        await releaseTab(pc, current, source);
        delete pc.targets[source];
        delete pc.recipes[source];
        delete current.tabs[source];
        if (current.comparisons) delete current.comparisons[source];
        current.reports = current.reports.filter(
          (row) => row.source !== source,
        );
        await persist(pc);
        await chrome.storage.session.set({ live: current });
        if (
          old &&
          (!pc.updates || origin(pc.updates.setup) !== origin(old.url)) &&
          !Object.values(pc.targets).some(
            (t) => origin(t.url) === origin(old.url),
          )
        )
          await chrome.permissions.remove({ origins: [origin(old.url)] });
        return describe(pc, current);
      }
      case 'updates': {
        const before = pc.updates?.setup;
        const setup =
          message.setup === null ? null : setupAddress(message.setup);
        if (setup && pc.site && origin(pc.site.board) === origin(setup))
          throw Error('Use a separate setup host.');
        if (setup && !(await allowed(setup)))
          throw Error('Allow this installation.');
        if (setup)
          pc.updates = await checkUpdate(
            setup,
            chrome.runtime.getManifest().version_name!,
          );
        else delete pc.updates;
        await persist(pc);
        if (
          before &&
          (!setup || origin(before) !== origin(setup)) &&
          origin(before) !== origin(pc.connection.apiUrl) &&
          !Object.values(pc.targets).some(
            (t) => origin(t.url) === origin(before),
          )
        )
          await chrome.permissions.remove({ origins: [origin(before)] });
        return describe(pc, current);
      }
      case 'imports':
        if (
          typeof message.enabled !== 'boolean' ||
          (message.enabled && !Object.keys(pc.targets).length)
        )
          throw Error('Choose a portal.');
        pc.imports = message.enabled;
        await persist(pc);
        return await refresh(pc, false);
      case 'toggle':
        pc.paused = !pc.paused;
        await persist(pc);
        if (pc.paused) {
          current.running = false;
          current.reports = [];
          delete current.checkedAt;
          await chrome.storage.session.set({ live: current });
          for (const source of pc.sources)
            await releaseTab(pc, current, source);
        }
        return await refresh(pc, !pc.paused);
      case 'alarm': {
        const result = await refresh(pc, false);
        const update = pc.updates;
        if (
          update &&
          (Date.now() < update.checkedAt ||
            Date.now() - update.checkedAt >= checkInterval)
        ) {
          pc.updates = (await allowed(update.setup))
            ? await checkUpdate(
                update.setup,
                chrome.runtime.getManifest().version_name!,
              )
            : {
                ...update,
                checkedAt: Date.now(),
                failed: true,
                available: undefined,
              };
          await persist(pc);
          return { ...result, updates: pc.updates };
        }
        return result;
      }
      case 'refresh':
        return await refresh(pc, true);
      default:
        return describe(pc, current);
    }
  } catch (error) {
    if (error instanceof AccessEnded) {
      await forget(pc);
      return {
        state: 'setup',
        message: 'The invitation or PC access has ended. Pair again.',
      };
    }
    const problem =
      'Couldn’t confirm this request. Check access and try again. Review the portal by hand.';
    if (pc?.state === 'paired') {
      const current = await live(pc);
      current.reports = [];
      delete current.checkedAt;
      await chrome.storage.session.set({ live: current });
      return { ...describe(pc, current, problem), courierAllowed: false };
    }
    return pc
      ? {
          state: 'pending',
          comparison: pc.comparison,
          expiresAt: pc.expiresAt,
          message: problem,
        }
      : { state: 'setup', message: problem };
  }
}

let queue = Promise.resolve();
function enqueue(message: Action | { action: 'alarm' }) {
  const next = queue.then(() => dispatch(message));
  queue = next.then(
    () => {},
    () => {},
  );
  return next;
}
chrome.runtime.onInstalled.addListener(() => {
  void chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true });
});
chrome.runtime.onStartup.addListener(() => {
  void init.then(async () => {
    const account = (await chrome.storage.local.get('account')).account as
      Enrollment | undefined;
    if (account?.state === 'paired')
      await chrome.alarms.create(alarm, { periodInMinutes: 0.5 });
  });
});
chrome.alarms.onAlarm.addListener((signal) => {
  if (signal.name === alarm) void enqueue({ action: 'alarm' }).catch(() => {});
});
chrome.runtime.onMessage.addListener((message: Action, sender, respond) => {
  if (
    sender.id !== chrome.runtime.id ||
    sender.url !== chrome.runtime.getURL('panel.html') ||
    sender.tab?.incognito
  )
    return false;
  void enqueue(message).then(respond, () => respond(null));
  return true;
});
