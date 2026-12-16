import type {
  OrderPortal,
  PortalTarget,
  PortalOrder,
} from '../../../packages/core/portal-recipe';
import type { CloudConnection } from '../../../packages/core/cloud-connection';
import type { PortalDelivery } from '../../../packages/core/portal-delivery';
import type { UpdateCheck } from './updates';

export type Action =
  | { action: 'view' | 'disconnect' | 'refresh' | 'approval' | 'toggle' }
  | { action: 'courier-access' }
  | { action: 'pair'; connection: CloudConnection; code: string }
  | { action: 'allow'; target: PortalTarget }
  | { action: 'imports'; enabled: boolean }
  | { action: 'updates'; setup: string | null }
  | { action: 'remove'; source: OrderPortal };
export interface PortalStatus {
  source: OrderPortal;
  state: 'stopped' | 'signed-out' | 'opening' | 'listening' | 'recipe-broken';
  orders: PortalOrder[];
  delivered?: PortalDelivery[];
  issue?: 'start' | 'unconfirmed';
}
export interface PanelState {
  state: 'setup' | 'pending' | 'paired';
  comparison?: string;
  sources?: OrderPortal[];
  targets?: Partial<Record<OrderPortal, PortalTarget>>;
  courierAllowed?: boolean;
  paused?: boolean;
  imports?: boolean;
  updates?: UpdateCheck;
  reports?: PortalStatus[];
  checkedAt?: number;
  expiresAt?: number;
  message: string;
}
