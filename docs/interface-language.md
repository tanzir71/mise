# Choose the interface language

The Bangla interface is an opt-in preview. Open the shop app with `?flags=banglaUi` to make the language button available on this installation. The first visit stays in English.

- On the first setup screen, choose **বাংলায় দেখুন** to use Bangla.
- In an existing shop, open **More → Business and outlet**. Choose **বাংলায় দেখুন** or **Use English**. Save any edited shop details first.
- The page reloads in the chosen language. The setting stays in the current browser and also works offline. It does not change the language selected for customer messages, the shop currency or the language on another device.

## Preview coverage

Setup, market labels, settings, shop navigation, Today, the counter, receipt controls and the catalogue use the shared Bangla copy and translated labels. The app keeps names, typed notes, item descriptions, payment references and receipt content as recorded. Latin and Bengali numerals can appear together.

Some tools, nested forms, error messages, public links, exported day summaries and the change history still use English. The full interface milestone remains open. This preview does not translate user content with an online service.

[Verification](interface-language-verification.json) checks the shared text keys, preserved substitutions, offline sales, customer preferences, switch back to English and responsive layouts.

## Khata and day closing

Open **খাতা** to create a customer, set a limit and review reminders. At the counter, choose **বাকি** and check the proposed balance. A receipt follows the shop’s customer language preference. Copying or opening it leaves confirmation to the person sending it.

Use **টাকা পেয়েছি** to record a payment. The cash and card labels are translated while wallet names and payment records stay intact. Under **আজ**, choose **ক্যাশবাক্সের টাকা গুনুন** to reconcile the day. A cash collection contributes to the cash count even after the interface is changed back to English.

[Ledger verification](interface-ledger-verification.json) covers the offline sale, receipt, collection, saved closing and the return to English. It also records responsive checks against C02, C04 and C05.

## Orders and prices

In **অর্ডার**, choose **নতুন অর্ডার**. Add an item from the catalogue or choose **পণ্য লিখুন** to enter one by hand. An item can wait for a price. Open **অর্ডারের দাম দিন**, enter a unit price and choose **পরবর্তী** to move to the next item. Use **দাম রাখুন** to save prices without sending a message.

The order list, progress labels, forms and payment controls use the shop interface preference. A product called `Ready` stays `Ready` even when the corresponding order status is displayed in Bangla. Pasted text and customer notes are kept as entered. Some linked tools, validation errors and imported warnings still use English.

[Order verification](interface-orders-verification.json) covers a two-line pickup order, Bangla price input, moving to the next line, the order queue and a switch back to English while offline. The layout references are C06, C07 and Desktop 09.
