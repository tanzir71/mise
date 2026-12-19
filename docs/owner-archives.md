# Transfer a complete shop

A shop with payment history can move to another device without re-entering payments. A private backup captures one point in time. It cannot activate a second live copy or post transactions. Keep using the existing outlet join for a shop that already has live sync.

## Set up the installation

Apply the repository migrations including the owner shop archives migration to your own backend. Choose **Join an outlet and sync devices** under [device features](feature-choices.md). Use the installation’s private connection and your verified phone account. The archive belongs to that account. The installation’s database administrators can access stored data.

## Move an offline shop

1. Open **Sync setup** as the local owner. Sign in and choose **Prepare complete copy**. Review the shop, outlet, date, payment count and size. Stop making changes on the original device while transferring.
2. **Download this copy** keeps the exact file for offline recovery. Choose **Upload to my account** to send it. Files include customer details, images and payment evidence. Do not share them publicly.
3. If interrupted, choose **Resume a saved file** with the same JSON file. Mise checks which parts the server has and verifies the complete copy before restoring. If storage fills, keep the source file and free space before retrying.
4. On the empty device choose **Join an existing outlet**, sign in to the same installation and select **Show my backups**. Choose **Review copy**, confirm the shop and select **Restore this shop**. Mise checks the account and the empty device again during the final write. A device with saved Inbox items should use the download and the ordinary restore review instead.
5. Open the local shop and [compare payment outcomes](restored-payments.md) as needed. Payment references, credentials and automatic sync each have separate controls.

Each account can hold ten copies of up to 50 MB each, including unfinished uploads. **Remove copy** asks for confirmation before deleting one server copy. Keep a separate private JSON file. Completed transfers are immutable.

## Deferred acceptance

Cover an interrupted upload, second-device restore, offline receipts, repeated parts, full storage, two unrelated phone accounts, revoked sessions, cancellations and explicit removal. Check both hosting paths and both languages. No live installation is required for feature development.
