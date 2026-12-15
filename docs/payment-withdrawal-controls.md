# Review and withdraw an original payment approval

The M41 payment preview is off by default. With the preview enabled, a signed-in operator can open **Sync settings → Review original approval**, compare a saved payment request with the server record and withdraw the original approval. Withdrawing an approval leaves recorded money alone. Recording a replacement payment requires a separate decision.

## What happens to the payment

Mise pauses background delivery during review. It checks the phone account, backend connection, outlet and staff member against the original request, its source and the latest server record. The operator must confirm the withdrawal separately. If the source, comparison or selection changes, Mise asks for a fresh review. The original source and backup controls remain available.

Before contacting the server, Mise saves a hold on the device. If the reply is lost, the approval stays unconfirmed. When delivery resumes, Mise checks the original outcome again. The hold prevents a second attempt to record money. If the server already accepted the payment, Mise keeps the actual receipt.

A withdrawal receipt cannot mark the shop as synced. The normal sync process first verifies the entire original group, its source and the server’s decision. It can then remove the withdrawn changes from the pending queue. Later cash entries keep their original order and IDs.

## Back up and restore

The complete backup works before the first successful sync. Format 5 packages a valid format 1–4 backup with the original source data and the outcomes already observed on the device. Business schema 13 stays unchanged. Local schema 34 stores these observations separately from outgoing commands.

Restore checks the selected file and the destination again before writing. It validates the original source, every attempted change and the links between receipts and copies. If storage fills up, the whole restore rolls back. The Inbox shows the outcome alongside the original source, with actual financial results taking precedence over an earlier unconfirmed request. The restored shop has no account binding, outgoing command or accepted sync position. A second complete export retains the full history.

An older export could omit this history. Mise now requires the complete backup when imported observations exist. If the original archive is damaged, the export stops and retains the observations on the device. An empty outgoing queue cannot mark that shop as synced. An earlier sign-in or upload plan cannot send the restored history.

## Large histories

- New local changes wake sync through their saved sequence number. A status refresh or an uncertain waiting count cannot create another command.
- Preparation and delivery share a checked original copy. Mise still verifies every stored byte, reloads the account and permissions, and reads the complete remote copy. It reuses decoded data only after checking the manifest, hashes, positions, counts and exact contents. A fresh restore runs the full validators.
- A single range read is safe only when the requested keys match every key in the owner’s range. Shared or partial ranges use individual lookups. Missing positions stay explicit, even when two different key sets have the same size.
- The byte decoder validates the alphabet, four-character groups, padding bits and decoded length in one pass. All size, request, lease and time limits remain unchanged.

## Local verification

The complete run covered 5,913 tests in 314 files. It passed 5,911 cases. The installation test failed during account verification after a server reply. The withdrawal test reached its ten-minute limit after it had restored and re-exported the pending backup. Both files passed on an unchanged rerun, taking 329.5 seconds and 552.1 seconds respectively. The verification checked the names and counts of every test across the two reports. No cases were skipped.

The withdrawal case kept all 5,000 charges, the million-code-unit note and the original image through two fresh restores, with a full re-export and a sync in between. No financial request replayed the attempted payment. Neither restore recreated permission to send.

### Browser and upgrade checks

The upgrade tests now construct the historical store sets for schemas 14, 20, 29 and 30. The earlier browser run passed 842 of 843 cases. Its only failure came from a schema-14 fixture that already had eight later stores and expected an upgrade to schema 29. The corrected test starts with the original 28 stores and indexes. It checks the image cache, operator, receipt, pending cash and download records after migration to schema 34, including all 23 new stores. All seven focused sync checks passed.

The receipt test now opens the manual form after a restore, checks the duplicate warning and the acknowledgement-only state of a reversed sale, and cancels without changing the sale count. It also checks that the backup restored no account binding or outgoing commands. The approval button’s visible text now matches its accessible name. The approval sheet keeps all three footer controls at 44 px, including at 360 px wide.

Both production builds passed the complete browser suite on the local preview. Each hosting path, `/` and `/mise/`, passed 843 cases across 113 files with one worker, no retries and no skipped cases. Lint, strict type checks and all 270 design export checks passed.

Each hosting path has 28 design comparisons across 360, 390, 768, 1024 and 1440 px. No page overflowed horizontally. The supplied M29 and Desktop 18 utility sheets and M25 shared source give the closest visual references for the new controls. The handover has no dedicated withdrawal frame, so the visual differences are informational. The [verification record](payment-withdrawal-controls-verification.json) includes the source hashes, test results and report hashes. Screenshots and raw logs stay local.

The local tests exercise the product controllers, SDK and HTTP handlers with PostgreSQL roles in PGlite. Authentication, storage and realtime use controlled test services. Hosted operation and independent concurrent PostgreSQL sessions remain unverified.

## Remaining work

[A new review after withdrawal](payment-replacement.md) is available in the same preview. M41 remains open for registration after restore, recovery after metadata or access changes, and final acceptance. Each installation supplies its own hosting, connection, accounts, credentials and phone numbers. GitHub Actions, Pages updates, hosted changes, provider setup, CI uploads and release tags remain on hold.
