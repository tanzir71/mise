# Choose the interface language

The Bangla interface is an opt-in preview. Open [Choose features on this device](feature-choices.md), select **English and Bangla interface** and save. The first visit stays in English.

- On the first setup screen, choose **বাংলায় দেখুন** to use Bangla.
- In an existing shop, open **More → Business and outlet**. Choose **বাংলায় দেখুন** or **Use English**. Save any edited shop details first.
- The page reloads in the chosen language. The setting stays in the current browser and also works offline. It does not change the language selected for customer messages, the shop currency or the language on another device.

## Preview coverage

Booking, consignment imports, stock availability, payment comparisons, customer details and daily planning include Bangla guidance. A repeated statement row shows its row number in Bangla. Consignment IDs and stock names are preserved exactly.

Setup, market labels, settings, shop navigation, Today, the counter, receipt controls and the catalogue use the shared Bangla copy and translated labels. The app keeps names, typed notes, item descriptions, payment references and receipt content as recorded. Latin and Bengali numerals can appear together.

Some diagnostics, original activity records and browser controls can still appear in English. The full technical changelog is available in English alongside the translated highlights. Customers and staff can choose a separate language on their links. The full interface milestone remains open. Mise does not send shop text to a translation service.

[Verification](interface-language-verification.json) checks the shared text keys, preserved substitutions, offline sales, customer preferences, switch back to English and responsive layouts.

## Khata and day closing

Open **খাতা** to create a customer, set a limit and review reminders. At the counter, choose **বাকি** and check the proposed balance. A receipt follows the shop’s customer language preference. Copying or opening it leaves confirmation to the person sending it.

Use **টাকা পেয়েছি** to record a payment. The cash and card labels are translated while wallet names and payment records stay intact. Under **আজ**, choose **ক্যাশবাক্সের টাকা গুনুন** to reconcile the day. A cash collection contributes to the cash count even after the interface is changed back to English.

[Ledger verification](interface-ledger-verification.json) covers the offline sale, receipt, collection, saved closing and the return to English. It also records responsive checks against C02, C04 and C05.

## Orders and prices

In **অর্ডার**, choose **নতুন অর্ডার**. Add an item from the catalogue or choose **পণ্য লিখুন** to enter one by hand. An item can wait for a price. Open **অর্ডারের দাম দিন**, enter a unit price and choose **পরবর্তী** to move to the next item. Use **দাম রাখুন** to save prices without sending a message.

The order list, progress labels, forms and payment controls use the shop interface preference. A product called `Ready` stays `Ready` even when the corresponding order status is displayed in Bangla. Pasted text and customer notes are kept as entered. Some linked tools, validation errors and imported warnings still use English.

[Order verification](interface-orders-verification.json) covers a two-line pickup order, Bangla price input, moving to the next line, the order queue and a switch back to English while offline. The layout references are C06, C07 and Desktop 09.

## Stock and suppliers

Choose **মজুত** and enter a phrase under **দ্রুত পরিবর্তন**. The names must match your stock names, local names or aliases. For example, if you use `মুরগি` for chicken and `তেল` for oil, try `২ কেজি মুরগি ব্যবহার করেছি, ১০ লিটার তেল এসেছে`. Select **যাচাই করুন** and check that 2 kg will be deducted and 10 litres added. The stock list keeps its old values until you save. You can always enter the quantities by hand.

- End an update with `ব্যবহার করেছি` for use, `এসেছে` for a delivery, `নষ্ট হয়েছে` for waste or `আছে` for a count. Separate changes with a comma or new line.
- Units include `কেজি`, `গ্রাম`, `লিটার`, `মিলিলিটার`, `পিস`, `হালি` and `ডজন`. Keep the original item units in the catalogue.
- Stock counts, supplier drafts, report options and backup controls follow the interface language. Supplier messages and backup data keep their original content. CSV and Excel downloads keep English headers for calculations. The phone number option starts unchecked. Some validation messages still use English.

[Stock verification](interface-stock-verification.json) checks the proposed and saved quantities, offline reload, a switch back to English and the recorded movement types against the original stock entries. Layout references are M16 and Desktop 04.

## Connection and sync

Enable `?flags=banglaUi,cloudSetup` in your own installation. Under **সেটিংস › সিঙ্ক সেটআপ**, choose **স্থানীয় যাচাইয়ের প্রস্তুতি নিন** to prepare a local review. You can do this offline with the connection fields empty. Preparing the review does not start an upload.

Your installer supplies a project URL and publishable key for your service when you choose to connect. Keep provider secrets in your private backend. Follow the [service setup guide](configure-services.md) for phone verification. Changing the display language leaves your account, review counts and pending work intact.

[Sync language verification](interface-sync-verification.json) compares the same offline shop in English and Bangla at five widths. The handover has no specific sync setup frame. Live provider and multi-device acceptance remain separate.

## Planning and guests

Open `?flags=banglaUi,planning,guests` and select Bangla. In **পরিকল্পনা**, choose **পূর্বাভাস বদলান** to add an event or change the expected demand. Names you enter stay as written, even when you switch languages.

In **অতিথি**, open a guest to check their number and offer preference. Choose **অফার পাঠাবেন না** to record an opt-out and confirm the choice before saving. Changing the display language leaves this choice in place. Message drafts still follow the shop’s customer language settings. A saved choice never sends a message.

[Offline checks](interface-planning-verification.json) cover the same event and guest in both languages. The layout references are M17, M21, Desktop 05 and Desktop 11.

## Team and performance

Enable `?flags=banglaUi,cloudSetup,staffTeam,staffGroup,performance,handOffs` on an installation with Team configured. In **কর্মী**, choose **কর্মী যোগ করুন** to add someone. Choose **এসেছেন বলে জানিয়েছেন** when a team member tells you they have arrived. The record keeps the member, time and manual check-in method when you change language.

The manager’s display language does not change staff messages, attendance permissions or performance calculations. [Local team checks](interface-team-verification.json) use a test service and compare the duty board, editor, group and results with M18, M19, M23, M34 and Desktop 10, 12, 13 and 15.

## Device setup

For installation and offline help, open **সেটিংস › এই ডিভাইস**. Select Bangla separately in each browser profile. Use a separate profile on the shared screen so the owner’s local shop and phone session stay private.

For shared screens, enable `?flags=banglaUi,deviceAccess` on your installation. Choose **যুক্ত করার কোড বানান** in device settings. Scan the QR or use **সেটআপ লিংক কপি করুন**. Compare all the verification groups on both devices before selecting **এই স্ক্রিন অনুমোদন করুন**. The staff screen then asks for the employee’s name and PIN.

[Local checks](interface-device-verification.json) cover two isolated browser profiles and compare the layouts with Desktop 14 and the Kitchen pairing frame.

## Kitchen and staff

Choose Bangla in the shared browser profile before pairing. On a kitchen screen with `kitchenScreen` enabled, **দেখেছি** acknowledges the ticket. **প্রস্তুত** marks it ready. On a phone, switch between **নতুন**, **রান্না হচ্ছে** and **প্রস্তুত**. Names, quantities and notes stay as entered.

Open **আমার সংরক্ষিত কাজ** to review your own original actions. If a connection is unavailable, keep the browser’s data and check for confirmation after reconnecting. You can also copy a ticket and speak to the desk.

[Offline kitchen checks](interface-kitchen-verification.json) cover the original actions and a reload with no network. The phone and tablet references are M36 and the Kitchen screen PWA.

## Shop links and posters

With `?flags=banglaUi,qrPosters`, open **দোকানের লিংক**. Check the public phone number, hours and delivery information before selecting **দোকানের লিংক তৈরি করুন**. Choose **কিউআর পোস্টার** and **PNG নামান** for a printable copy. Check the destination before displaying the poster.

Changing the owner’s interface language preserves the published link. It also leaves the guest’s message language and your shop’s original descriptions in place. [Offline checks](interface-shop-verification.json) decode a downloaded PNG and compare the link and shop details after switching back to English. Layout references include M35, the desktop storefront and M09.

## Online shop

Choose Online shop with `?flags=banglaUi,shopDispatch`. Under **পণ্য**, select **যোগ করুন** and enter a price and whole-piece count for each size or colour. The count available to sell falls when you confirm an order. Your product names, categories and sizes stay as entered.

Open **অর্ডার** to confirm the order and mark it packed. In **কুরিয়ার বুক করুন**, select **পার্সেল পাঠান**. Arrange the delivery with your own courier, then save the consignment ID in Mise. Use **টাকার হিসাব** to review payouts and returns. Switching languages keeps the original booking, stock counts, courier column headings and customer details.

[Offline dispatch checks](interface-dispatch-verification.json) use SM01–SM04 and S02–S05 as references. They use a sample consignment ID and make no booking with a courier.

## Inbox and invoice capture

Open `?flags=banglaUi,shareTarget,ocr` and go to **ইনবক্স**. Choose **হাতে যোগ করুন** to keep the original on this device. Select **চালান বা মজুত** and check the details before recording a purchase. Choosing a category alone changes neither money nor stock.

The [local checks](interface-inbox-verification.json) use M25 and M26 as phone references. They cover archiving and reopening an item, payment choices, and the invoice screen before choosing a photo. The browser supplies the file picker in its own language.

## Payment review

Enable `?flags=banglaUi,shareTarget,paymentText` for your installation. Choose **পেমেন্ট** on a saved message. Compare the amount, method and time with the original and check that the money actually reached your account. **যাচাই করা তথ্য রাখুন** saves the review. You still need to link a receipt or explicitly record a new payment. Check existing receipts before recording anything.

[Local payment checks](interface-payments-verification.json) use a synthetic offline message. They compare the review and saved details in Bangla and English. The handover has no dedicated payment review screen. M25, M29 and M20 show the related source, sheet and Inbox layouts.

## Live store and service checks

Use `?flags=banglaUi,liveStore,startService` on an installation with an owner session. In **সরাসরি**, switch to **সব শাখা** to compare branches. Each currency has its own total. **সেবা শুরু করুন** shows how many checks are ready and which devices need attention. Checking the reports leaves the service stopped until you choose to start it.

[Local checks](interface-live-verification.json) use three sample outlets, two currencies and eight device reports. The references are M37, M38, M30, their desktop dashboards and Desktop 16.

## Operator permissions and setup

Open `?flags=banglaUi,agentSetup` and go to **অপারেটর**. For each task, **দেখুন** allows observation, **জিজ্ঞাসা করুন** requires approval and **নিজে করুন** applies the shop’s configured limits. Saving those choices leaves a paused operator paused. To connect your own installation use **সহকারী যুক্ত করুন** and enter your public connector address without sign-in details.

[Local checks](interface-operator-verification.json) use a test shop, a blank connector and an invalid sample URL. They compare M31, M32 and the desktop operator and connection frames.

## Tasks and saved requests

Enable `?flags=banglaUi,ownerTasks` with your own shop service. Open **ইনবক্স** and select **হাতে কাজ যোগ করুন**. A decision applies only to the task. In **সমাধান হয়েছে**, you can review the original decision and choose **শেষ সিদ্ধান্ত ফিরিয়ে নিন** if available. **সংরক্ষিত কাজের অনুরোধ** shows your recovery options.

[Local checks](interface-tasks-verification.json) follow one sample task through a change of language. M20 shows the Inbox and Desktop 14 shows the related settings layout.

## Notification choices

With `?flags=banglaUi,ownerTasks`, open **বিজ্ঞপ্তি**. Choose **এখানে চালু করুন** for this browser. To receive urgent Inbox alerts too, select **জরুরি সতর্কতা চালু করুন** separately.

You can choose **জরুরি সতর্কতা বন্ধ করুন** offline. After reconnecting, open **আগের জরুরি সতর্কতার সেটআপ** to confirm any pending removal with the original account. [Local checks](interface-alerts-verification.json) use a simulated notification service and the M20 and Desktop 14 layouts.

## App navigation and supplier history

In **মজুত**, open **সরবরাহকারী**. An archived contact has the label **আর্কাইভে**. Open it to check the original phone number and note. Choose **সরবরাহকারী ফিরিয়ে আনুন** to make the contact available again.

[Offline checks](interface-shell-verification.json) preserve the supplier name and note, check release navigation and shared screen setup, and restore the same contact after switching to English. M16 and Desktop 04 provide the stock layouts.

## Staff and customer links

Staff can select **বাংলা** on their shift link to read their role, attendance and saved check-in details. A customer can choose **বাংলা** or **EN** on their tracking or khata link. These choices apply to the open page. While opening a public link, Mise uses the visitor’s browser language for English or Bangla. A staff member’s saved language takes over once the shift opens unless they already made a choice. Unavailable links have a language switch. None of these changes affect the shop language.

[Local checks](interface-visitors-verification.json) compare the recorded attendance and the original customer balance across language changes and return to the owner’s setting. The comparison frames are M07 and C10.

## Connection guidance

A new installation starts with blank connection fields. If you open Live or Inbox before connecting your own service, **সিঙ্ক সেটআপ খুলুন** opens the connection form. Return to **আজ** to keep working locally. Where a saved request belongs to a previous account, the app explains which sign-in is needed.

[Local checks](interface-guidance-verification.json) open these pages with no provider or account, check that no verification code can be requested and return to the local shop. The layout references are M37, M20 and their desktop counterparts.

## Validation messages

An invalid price is flagged on the relevant row in **তালিকা পেস্ট করুন**. Use a comma between the item name and price. In **দ্রুত পরিবর্তন**, correct unknown items or amounts in the text and select **যাচাই করুন** again before saving.

[Offline checks](interface-feedback-verification.json) show rejected rows and preserve a product name that contains replacement characters. The screen references are M28, Desktop 14, M16 and Desktop 04.

## Day summaries

Choose **দিনের সারাংশ দেখুন** on Today, then **সারাংশ শেয়ার করুন**. Review the saved totals and original note before sharing. When the clipboard is unavailable, **নিজে কপি করুন** shows the same text for manual selection.

[Offline checks](interface-summaries-verification.json) compare the same closing in both languages, including a cash difference and a note with English and Bangla text. If you add a cash difference as a walk-in sale and then undo the closing, the shared summary identifies the reversal. The nearest reference views are C00, Desktop 03, M29 and Desktop 18.

## Release notes

Open **More → What’s new** to read highlights in the current device language. **পরীক্ষামূলক সুবিধা** identifies changes that depend on shop settings. Open **পরিবর্তনের পুরো তালিকা (ইংরেজি)** for the original English record.

[Offline checks](interface-updates-verification.json) cover the first visit without a connection, the release dates, keyboard controls and the switch back to English. The nearest references are M27 and Desktop 14. There is no separate release notes frame.

## Installation guidance

During setup open **এই ডিভাইসে Mise ইনস্টল করুন**. In an existing shop, open **More → This device**. Use the menu option named in the instructions for your browser. If you dismiss the prompt, the instructions stay visible. An accepted request still needs confirmation from the browser.

[Local checks](interface-install-verification.json) simulate browser events and mobile user agents. They cover manual steps offline, the difference between requested and installed states and five widths. M33 and Desktop 14 are the closest references. Physical phone installation remains unverified.
