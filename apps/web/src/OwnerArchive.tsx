import { useRef, useState, useEffect } from 'react';
import { Button, Card } from '@mise/ui/primitives.tsx';
import type { SetupSnapshot } from '@mise/core/models';
import type { CloudConnection } from '@mise/core/cloud-connection';
import type { BackupPreview } from '@mise/core/backup';
import { MAX_BACKUP_BYTES } from '@mise/core/backup-tables';
import type { PhoneAuth } from './data/phone-auth';
import { db } from './data/db';
import { backupFile, downloadFile, readBackupText } from './data/export-files';
import { openArchive, type ArchiveEntry } from './data/owner-archive';
import { bangla } from './interface-language';

const t = (english: string, bn: string) => (bangla ? bn : english);
const when = (date: string | number) =>
  new Date(date).toLocaleString(bangla ? 'bn-BD' : 'en-GB');
type Review = { file: File; preview: BackupPreview; fromCloud: boolean };
export function OwnerArchive({
  auth,
  config,
  setup,
  disabled,
}: {
  auth: PhoneAuth;
  config: CloudConnection;
  setup?: SetupSnapshot;
  disabled: boolean;
}) {
  const [items, setItems] = useState<ArchiveEntry[] | null>(null);
  const [review, setReview] = useState<Review | null>(null);
  const [remove, setRemove] = useState('');
  const [restore, setRestore] = useState<Review | null>(null);
  const [message, setMessage] = useState('');
  const [progress, setProgress] = useState<number | null>(null);
  const [failed, setFailed] = useState(false);
  const [full, setFull] = useState(false);
  const active = useRef<AbortController | null>(null);
  const blocked = disabled || progress !== null;
  useEffect(
    () => () => {
      active.current?.abort();
      active.current = null;
    },
    [auth, config],
  );
  async function run(
    work: (
      session: Awaited<ReturnType<typeof openArchive>>,
      update: (n: number) => void,
      signal: AbortSignal,
    ) => Promise<void>,
  ) {
    if (disabled || active.current) return;
    const request = new AbortController();
    active.current = request;
    setProgress(0);
    setMessage('');
    setFailed(false);
    setFull(false);
    setRemove('');
    try {
      const session = await openArchive(config, auth, request.signal);
      if (!request.signal.aborted)
        await work(
          session,
          (n) => {
            if (!request.signal.aborted) setProgress(n);
          },
          request.signal,
        );
    } catch (error) {
      if (active.current === request) {
        if (request.signal.aborted) {
          setMessage(
            t(
              'Stopped. Keep the original file to resume.',
              'থামানো হয়েছে। আবার শুরু করতে মূল ফাইলটি রাখুন।',
            ),
          );
        } else if (
          error instanceof Error &&
          error.name === 'QuotaExceededError'
        ) {
          setFull(true);
        } else setFailed(true);
      }
    } finally {
      if (active.current === request) {
        active.current = null;
        setProgress(null);
      }
    }
  }
  async function owner() {
    const current = await db.setup(),
      binding = await db.cloudState.get('binding');
    if (
      !setup ||
      !current ||
      current.owner.role !== 'owner' ||
      current.business.id !== setup.business.id ||
      current.owner.id !== setup.owner.id ||
      current.outlet.id !== setup.outlet.id ||
      (binding && binding.phase !== 'cancelled') ||
      (await db.operatorState.get('active'))
    )
      throw Error();
  }
  function prepare(file?: File) {
    setReview(null);
    setRestore(null);
    void run(async (session, _update, signal) => {
      await owner();
      const source =
        file ?? backupFile((await db.readCompleteBackup()).portable);
      if (!source.size || source.size > MAX_BACKUP_BYTES) throw Error();
      const preview = await db.previewRestore(await readBackupText(source));
      await owner();
      session.assertCurrent();
      if (!signal.aborted)
        setReview({ file: source, preview, fromCloud: false });
    });
  }
  function restoreLocal() {
    if (
      setup ||
      !review?.fromCloud ||
      restore !== review ||
      review.preview.replacesShopName !== null
    )
      return;
    setRestore(null);
    void run(async (session, _update, signal) => {
      const text = await readBackupText(review.file);
      if (
        (await db.setup()) ||
        (await db.inboxItems.count()) ||
        (await db.operatorState.get('active')) ||
        signal.aborted
      )
        throw Error();
      await db.restoreBackup(text, review.preview, {
        emptyDevice: true,
        assertCurrent: session.assertCurrent,
      });
      location.assign(import.meta.env.BASE_URL);
    });
  }
  function upload() {
    if (!review || review.fromCloud) return;
    void run(async (session, update, signal) => {
      await owner();
      await session.upload(review.file, update);
      const latest = await session.list();
      if (signal.aborted) return;
      setItems(latest);
      setReview(null);
      setMessage(
        t(
          'Complete copy saved. Automatic sync has not started.',
          'সম্পূর্ণ কপি সংরক্ষিত হয়েছে। স্বয়ংক্রিয় সিঙ্ক শুরু হয়নি।',
        ),
      );
    });
  }
  return (
    <Card className="app-panel cloud-review archive-panel">
      <h2>{t('Private shop backups', 'দোকানের ব্যক্তিগত ব্যাকআপ')}</h2>
      <p>
        {t(
          'Transfer a complete shop with payment history through your signed-in account. Copies include customer details and images. Only use your own installation.',
          'নিজের অ্যাকাউন্টে পেমেন্টের ইতিহাসসহ সম্পূর্ণ দোকান স্থানান্তর করুন। কপিতে ক্রেতার তথ্য ও ছবি থাকে। শুধু নিজের সার্ভার ব্যবহার করুন।',
        )}
      </p>
      <p>
        {t(
          'Up to 10 copies. A backup does not merge records or turn on live sync.',
          'সর্বোচ্চ ১০টি কপি। ব্যাকআপে তথ্য মিশে যায় না বা লাইভ সিঙ্ক চালু হয় না।',
        )}
      </p>
      <div className="order-review-actions">
        {setup && (
          <Button
            kind="secondary"
            type="button"
            disabled={blocked}
            onClick={() => prepare()}
          >
            {t('Prepare complete copy', 'সম্পূর্ণ কপি তৈরি করুন')}
          </Button>
        )}
        <Button
          kind="secondary"
          type="button"
          disabled={blocked}
          onClick={() =>
            void run(async (session) => setItems(await session.list()))
          }
        >
          {t('Show my backups', 'আমার ব্যাকআপ দেখুন')}
        </Button>
      </div>
      {setup && (
        <details>
          <summary>
            {t('Resume a saved file', 'সংরক্ষিত ফাইল থেকে আবার শুরু করুন')}
          </summary>
          <label>
            {t(
              'Choose the same Mise backup to resume an interrupted upload.',
              'অসমাপ্ত আপলোড চালাতে একই Mise ব্যাকআপটি বেছে নিন।',
            )}
            <input
              type="file"
              accept=".json,application/json"
              disabled={blocked}
              onChange={(e) => {
                const file = e.currentTarget.files?.[0];
                e.currentTarget.value = '';
                if (file) prepare(file);
              }}
            />
          </label>
        </details>
      )}
      {progress !== null && (
        <div role="status">
          {t('Working…', 'কাজ চলছে…')} {progress}%
          <Button
            kind="ghost"
            type="button"
            onClick={() => active.current?.abort()}
          >
            {t('Stop', 'থামুন')}
          </Button>
        </div>
      )}
      {full && (
        <p role="alert">
          {t(
            'Storage is full. Your shop was not replaced. Download the copy, free space and try again.',
            'জায়গা নেই। দোকানের তথ্য বদলায়নি। কপিটি ডাউনলোড করে জায়গা খালি করুন ও আবার চেষ্টা করুন।',
          )}
        </p>
      )}
      {failed && (
        <p role="alert">
          {t(
            'Could not finish. Keep the original, check your connection and backup space, then retry.',
            'কাজ শেষ হয়নি। মূল কপি রাখুন। সংযোগ ও ব্যাকআপের জায়গা দেখে আবার চেষ্টা করুন।',
          )}
        </p>
      )}
      {message && <p role="status">{message}</p>}
      {review && (
        <section>
          <h3 dir="auto">
            {review.preview.shopName} · {review.preview.outletName}
          </h3>
          <p>
            {t('Payment records', 'পেমেন্টের রেকর্ড')} ·{' '}
            {review.preview.counts.payments}
          </p>
          <p>
            {when(review.preview.exportedAt)} · {review.preview.records}{' '}
            {t('records', 'রেকর্ড')} · {Math.ceil(review.file.size / 1024)} KB
          </p>
          {review.fromCloud &&
          !setup &&
          review.preview.replacesShopName === null ? (
            <>
              <label>
                <input
                  type="checkbox"
                  checked={restore === review}
                  disabled={blocked}
                  onChange={(e) => setRestore(e.target.checked ? review : null)}
                />{' '}
                {t(
                  'Restore this copy on this empty device. The shop will open offline.',
                  'ফাঁকা ডিভাইসে এই কপি ফেরান। দোকানটি অফলাইনে খুলবে।',
                )}
              </label>
              <Button
                disabled={blocked || restore !== review}
                onClick={restoreLocal}
              >
                {t('Restore this shop', 'এই দোকান ফিরিয়ে আনুন')}
              </Button>
            </>
          ) : (
            review.fromCloud && (
              <p>
                {t(
                  'Download this copy. Choose Restore a backup in setup and review the replacement before confirming.',
                  'কপিটি ডাউনলোড করুন। সেটআপে ব্যাকআপ ফেরানোর অপশন বেছে নিয়ে পরিবর্তন দেখে নিশ্চিত করুন।',
                )}
              </p>
            )
          )}
          <div className="order-review-actions">
            <Button
              kind="secondary"
              disabled={blocked}
              onClick={() => downloadFile(review.file)}
            >
              {t('Download this copy', 'এই কপি ডাউনলোড করুন')}
            </Button>
            {!review.fromCloud && (
              <Button disabled={blocked} onClick={upload}>
                {t('Upload to my account', 'আমার অ্যাকাউন্টে আপলোড করুন')}
              </Button>
            )}
            <Button
              kind="ghost"
              disabled={blocked}
              onClick={() => {
                setReview(null);
                setRestore(null);
              }}
            >
              {t('Close', 'বন্ধ করুন')}
            </Button>
          </div>
        </section>
      )}
      {items?.length === 0 && (
        <p>{t('No copies in this account.', 'এই অ্যাকাউন্টে কোনো কপি নেই।')}</p>
      )}
      {items?.map((row) => (
        <section key={row.digest}>
          <p>
            {when(row.saved ?? row.started)} · {Math.ceil(row.bytes / 1024)} KB
            · {row.digest.slice(0, 8)}
          </p>
          {!row.saved && <p>{t('Incomplete upload', 'অসমাপ্ত আপলোড')}</p>}
          <div className="order-review-actions">
            {row.saved && (
              <Button
                kind="secondary"
                disabled={blocked}
                onClick={() =>
                  void run(async (session, update) => {
                    setRestore(null);
                    setReview(null);
                    const result = await session.download(row, update);
                    setReview({ ...result, fromCloud: true });
                  })
                }
              >
                {t('Review copy', 'কপি দেখুন')}
              </Button>
            )}
            {remove === row.digest ? (
              <>
                <Button
                  disabled={blocked}
                  onClick={() =>
                    void run(async (session) => {
                      await session.remove(row.digest);
                      setItems(await session.list());
                    })
                  }
                >
                  {t('Permanently delete this copy', 'এই কপি স্থায়ীভাবে মুছুন')}
                </Button>
                <Button
                  kind="ghost"
                  disabled={blocked}
                  onClick={() => setRemove('')}
                >
                  {t('Cancel', 'বাতিল')}
                </Button>
              </>
            ) : (
              <Button
                kind="ghost"
                disabled={blocked}
                onClick={() => setRemove(row.digest)}
              >
                {t('Remove copy', 'কপি সরান')}
              </Button>
            )}
          </div>
        </section>
      ))}
    </Card>
  );
}
