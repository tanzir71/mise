import type {
  OrderPortal,
  PortalTarget,
  PortalOrder,
} from '../../../packages/core/portal-recipe';
import type { CloudConnection } from '../../../packages/core/cloud-connection';

export type Action =
  | { action: 'view' | 'disconnect' | 'refresh' | 'approval' | 'toggle' }
  | { action: 'pair'; connection: CloudConnection; code: string }
  | { action: 'allow'; target: PortalTarget }
  | { action: 'remove'; source: OrderPortal };
export interface PortalStatus {
  source: OrderPortal;
  state: 'stopped' | 'signed-out' | 'opening' | 'listening' | 'recipe-broken';
  orders: PortalOrder[];
}
export interface PanelState {
  state: 'setup' | 'pending' | 'paired';
  comparison?: string;
  sources?: OrderPortal[];
  targets?: Partial<Record<OrderPortal, PortalTarget>>;
  paused?: boolean;
  reports?: PortalStatus[];
  checkedAt?: number;
  expiresAt?: number;
  message: string;
}
