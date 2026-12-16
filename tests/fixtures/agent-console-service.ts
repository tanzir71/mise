import { mcpFixture } from '../remote-mcp-fixture';
import { request } from '../remote-operator-fixture';
import { shopData } from '../remote-shop-fixture';
import { paymentArgs } from '../remote-dispatch-fixture';

export async function startAgentConsole() {
  return {
    ...(await mcpFixture(process.cwd())),
    request,
    shopData,
    paymentArgs,
  };
}
