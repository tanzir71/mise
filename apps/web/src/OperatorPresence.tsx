import { lazy, Suspense } from 'react';
import type { SetupSnapshot } from '@mise/core/models';
import { useOperatorControl } from './activity-context';
const Presence = lazy(() =>
  import('./OperatorControls').then((module) => ({
    default: module.RecordPresence,
  })),
);
export type PresenceProps = {
  setup: SetupSnapshot;
  kind: 'order' | 'chat';
  id: string;
};
export function OperatorPresence(props: PresenceProps) {
  return useOperatorControl() &&
    ['owner', 'manager'].includes(props.setup.owner.role) ? (
    <Suspense fallback={null}>
      <Presence key={props.kind + props.id} {...props} />
    </Suspense>
  ) : null;
}
