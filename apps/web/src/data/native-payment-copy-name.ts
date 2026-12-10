import type { MiseDatabase } from './db';

export const nativePaymentCopyJournalName = (db: Pick<MiseDatabase, 'name'>) =>
  'mise-native-payment-copies:' + db.name;
