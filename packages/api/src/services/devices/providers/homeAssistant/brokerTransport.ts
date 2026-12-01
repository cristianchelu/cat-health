import type { Kysely } from 'kysely';
import type { Database } from '../../../../database/index.ts';
import { ProviderPermanentError } from '../../providerFailure.ts';
import type { AccountDirectory, MqttTransport } from '../../types.ts';

/**
 * The connected transport of the broker account an account is sent through.
 * Throws with a reason fit for the account's health: a broker that is off,
 * starting or down is worth waiting for, one that is gone or cannot carry
 * messages is not.
 */
export async function resolveBrokerTransport(
  db: Kysely<Database>,
  accounts: AccountDirectory,
  brokerAccountId: number,
): Promise<MqttTransport> {
  const broker = await db
    .selectFrom('provider_account')
    .select(['name', 'enabled'])
    .where('id', '=', brokerAccountId)
    .executeTakeFirst();
  if (!broker) {
    throw new ProviderPermanentError('Its broker no longer exists');
  }
  if (!broker.enabled) throw new Error(`${broker.name} is switched off`);

  const manager = accounts.getAccountManager(brokerAccountId);
  if (!manager) throw new Error(`${broker.name} is not running`);
  const transport = manager.mqttTransport?.();
  if (!transport) {
    throw new ProviderPermanentError(`${broker.name} cannot carry messages`);
  }
  if (!transport.connected) throw new Error(`${broker.name} is not connected`);
  return transport;
}
